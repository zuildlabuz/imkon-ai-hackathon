-- Apply once in a NEW Supabase project's SQL Editor. Schema only; no demo data.
create table public.preferences (
 user_id uuid primary key references auth.users(id) on delete cascade,
 settings jsonb not null default '{}'::jsonb,
 updated_at timestamptz not null default now()
);
create table public.rooms (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 title text not null check (char_length(title) between 1 and 120),
 created_at timestamptz not null default now()
);
create table public.room_members (
 room_id uuid not null references public.rooms(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 joined_at timestamptz not null default now(),
 primary key (room_id,user_id)
);
create table public.messages (
 id uuid primary key default gen_random_uuid(),
 room_id uuid not null references public.rooms(id) on delete cascade,
 sender_id uuid not null references auth.users(id) on delete cascade,
 body text not null check (char_length(body) between 1 and 2000),
 created_at timestamptz not null default now()
);
create index messages_room_created on public.messages(room_id,created_at);
create index members_user_room on public.room_members(user_id,room_id);
alter table public.preferences enable row level security;
alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.messages enable row level security;
-- Security-definer helper avoids recursive membership RLS. No public table writes.
create function public.is_room_member(target uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.room_members m where m.room_id=target and m.user_id=(select auth.uid()));
$$;
revoke all on function public.is_room_member(uuid) from public;
grant execute on function public.is_room_member(uuid) to authenticated;
create function public.add_room_owner() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.room_members(room_id,user_id) values(new.id,new.owner_id);
 return new;
end; $$;
revoke all on function public.add_room_owner() from public;
create trigger on_room_created after insert on public.rooms for each row execute function public.add_room_owner();
-- Possession of the unguessable invite UUID grants authenticated membership, up to 5 people.
create function public.join_room(room_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare member_count integer;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 perform 1 from public.rooms r where r.id=join_room.room_id for update;
 if not found then raise exception 'Room not found'; end if;
 if exists(select 1 from public.room_members m where m.room_id=join_room.room_id and m.user_id=auth.uid()) then return; end if;
 select count(*) into member_count from public.room_members m where m.room_id=join_room.room_id;
 if member_count>=5 then raise exception 'Room is full (5 participants)'; end if;
 insert into public.room_members(room_id,user_id) values(join_room.room_id,auth.uid());
end; $$;
revoke all on function public.join_room(uuid) from public;
grant execute on function public.join_room(uuid) to authenticated;
create policy preferences_own on public.preferences for all to authenticated using(user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
create policy rooms_create on public.rooms for insert to authenticated with check(owner_id=(select auth.uid()));
create policy rooms_read on public.rooms for select to authenticated using(owner_id=(select auth.uid()) or public.is_room_member(id));
create policy members_read on public.room_members for select to authenticated using(public.is_room_member(room_id));
create policy messages_read on public.messages for select to authenticated using(public.is_room_member(room_id));
create policy messages_send on public.messages for insert to authenticated with check(sender_id=(select auth.uid()) and public.is_room_member(room_id));
-- Explicit grants; membership creation is RPC-only, messages append-only.
revoke all on public.preferences,public.rooms,public.room_members,public.messages from anon,authenticated;
grant select,insert,update,delete on public.preferences to authenticated;
grant select,insert on public.rooms to authenticated;
grant select on public.room_members to authenticated;
grant select,insert on public.messages to authenticated;
