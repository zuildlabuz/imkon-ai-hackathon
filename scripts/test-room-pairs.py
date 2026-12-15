"""5-minute Imkon signaling test. Password on stdin. No voice providers or physical media."""
import argparse, collections, concurrent.futures, http.client, json, re, sys, time, uuid

parser=argparse.ArgumentParser()
parser.add_argument('asset')
parser.add_argument('--live',action='store_true')
parser.add_argument('--port',type=int,default=4072)
parser.add_argument('--username',required=True)
args=parser.parse_args()
host='imkon.terantrade.uz'
base={'Host':host,'Origin':'https://'+host,'Content-Type':'application/json','Accept-Encoding':'identity',
      'User-Agent':'Imkon-Soak/1.0'}
if not args.live: base.update({'X-Forwarded-For':'127.0.0.1','X-Forwarded-Proto':'https'})

def ensure(ok,stage):
    if not ok: raise RuntimeError(stage)

def request(path,data=None,headers=None,stream=False,status=200):
    c=http.client.HTTPSConnection(host,timeout=20) if args.live else http.client.HTTPConnection('127.0.0.1',args.port,timeout=20)
    try:
        c.request('GET' if data is None else 'POST',path,None if data is None else json.dumps(data).encode(),{**base,**(headers or {})})
        r=c.getresponse()
        ensure(r.status==status,'HTTP '+str(r.status)+' '+path.split('/')[-1])
        if stream:
            ensure(r.getheader('Content-Type','').startswith('application/x-ndjson'),'event stream type')
            return r,c
        raw=r.read()
        result=json.loads(raw) if r.getheader('Content-Type','').startswith('application/json') else raw
        return result,r.getheader('Set-Cookie','')
    finally:
        if not stream or sys.exc_info()[0]: c.close()

rooms=[]
cookie={}
class Pair:
    def __init__(self,index):
        self.index=index
        self.seats=[]
        self.connections={}
        self.history=[]
        self.receipts={}
        self.count=collections.Counter()
        self.order=0
    def setup(self):
        owner=request('/api/rooms/create',dict(name='Voice test',capacity=2,mode='voice'),cookie)[0]
        self.code=owner['code']
        self.path='/api/rooms/'+self.code
        self.seats.append(owner)
        guest=request('/api/rooms/join',dict(name='Sign test',code=self.code,mode='sign'))[0]
        self.seats.append(guest)
        ensure(guest['code']==self.code and 'iceServers' not in guest,'guest admission')
        for i in range(2): self.subscribe(i)
    def headers(self,i):
        return {'Authorization':'Bearer '+self.seats[i]['token'],**(cookie if i==0 else {})}
    def action(self,i,data,status=200):
        return request(self.path+'/action',data,self.headers(i),status=status)[0]
    def read(self,i):
        while True:
            line=self.connections[i][0].readline()
            ensure(line,'event stream closed')
            if line.strip(): return json.loads(line)
            self.count['heartbeats']+=1
    def subscribe(self,i):
        self.connections[i]=request(self.path+'/events',headers=self.headers(i),stream=True)
        snap=self.read(i)
        ensure(snap['type']=='snapshot' and snap['members']==[s['self'] for s in self.seats],'membership isolation')
        ensure(snap['messages']==self.history[-50:],'snapshot missed-message recovery')
        if i==1:
            for receipt in self.receipts.values():
                ensure(self.read(i)==receipt,'replayed acknowledgement')
                self.count['restored_receipts']+=1
    def disconnect(self,i):
        r,c=self.connections.pop(i)
        r.close()
        c.close()
    def turn(self,n):
        kind=('voice','sign','text')[n%3]
        sender=0 if kind=='voice' else 1 if kind=='sign' else n%2
        recovery=n==30
        if recovery: self.disconnect(1)
        msg=dict(type='message',id=str(uuid.uuid4()),kind=kind,text='Sinov %d %d'%(self.index,n))
        result=self.action(sender,msg)['message']
        ensure(result['author']==self.seats[sender]['self'] and all(result[key]==msg[key] for key in ('text','id','kind')),'message authorship')
        self.history.append(result)
        self.count[kind]+=1
        for i in list(self.connections):
            # Strict ordering detects any extra receipts sent to the voice listener or another room.
            ensure(self.read(i)==dict(type='message',message=result),'cross-room, duplicate or missing message')
            self.count['live_deliveries']+=1
        if recovery:
            self.subscribe(1)
            self.count['recovered_messages']+=1
        if kind=='sign':
            for state in ['playing','played']:
                self.order+=1
                data=dict(type='playback',id=msg['id'],status=state,order=self.order)
                if n==1 and state=='playing':
                    self.action(1,data,status=400)
                    self.count['denied_signer_ack']+=1
                ensure(self.action(0,data).get('ok'),'playback response')
                event=dict(type='playback',id=msg['id'],status=state)
                ensure(self.read(1)==event,'signer playback event')
                self.receipts[msg['id']]=event
                self.count[state]+=1
    def cleanup(self):
        success=True
        for i in list(self.connections):
            try: self.disconnect(i)
            except Exception: success=False
        for i in reversed(range(len(self.seats))):
            try: self.action(i,{'type':'leave'})
            except Exception: success=False
        return success

def totals():
    return dict(sum((p.count for p in rooms),collections.Counter()))

def run():
    name=args.asset.split('/')[-1]
    ensure(re.fullmatch(r'index-[\w-]{6,}\.js',name),'expected release identifier')
    html,_=request('/')
    ensure(('/assets/'+name).encode() in html and b'imkon.zuildlab.uz' not in html,'release mismatch')
    request('/api/session',status=401)
    pw=sys.stdin.readline().strip()
    ensure(bool(pw),'missing password')
    answer,header=request('/api/login',dict(username=args.username,password=pw))
    ensure('Secure' in header and 'HttpOnly' in header,'session cookie')
    cookie['Cookie']=header.split(';')[0]
    for n in range(3):
        room=Pair(n)
        rooms.append(room)
        room.setup()
    ensure(len({p.code for p in rooms})==3,'independent codes')
    for i,p in enumerate(rooms):
        other=rooms[(i+1)%3]
        request(other.path+'/action',dict(type='message',kind='text',text='Isolation',id=str(uuid.uuid4())),p.headers(1),status=403)
        p.count['cross_room_denied']+=1
    print('Three voice/sign pairs ready. Messaging + simulated playback receipts only. No media or provider calls.',flush=True)
    start=time.monotonic()
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        for n in range(61):
            time.sleep(max(0,start+5*n-time.monotonic()))
            list(pool.map(lambda p:p.turn(n),rooms))
            if n%12==0: print('Elapsed %.1fs'%(time.monotonic()-start),totals(),flush=True)
    ensure(time.monotonic()-start>=300,'minimum duration')
    for key,value in dict(voice=63,sign=60,text=60,playing=60,played=60,live_deliveries=363,recovered_messages=3,restored_receipts=30,cross_room_denied=3,denied_signer_ack=3).items():
        ensure(totals().get(key)==value,'count '+key)

success=False
try:
    run()
    success=True
except (Exception,KeyboardInterrupt) as exc:
    print('FAIL',str(exc) if type(exc) is RuntimeError else type(exc).__name__,totals(),flush=True)
finally:
    closed=all([p.cleanup() for p in rooms])
    if cookie:
        try: request('/api/logout',{'ok':True},cookie)
        except Exception: closed=False
    print('cleanup',closed,flush=True)
if not success or not closed: sys.exit(1)
print('PASS 300s signaling soak',flush=True)
