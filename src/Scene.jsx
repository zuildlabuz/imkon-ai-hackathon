import {useEffect,useRef} from 'react';
import * as THREE from 'three';
export default function Scene(){
 const ref=useRef(null);
 useEffect(()=>{
  const el=ref.current;let renderer; let frame; let active=true;
  try {renderer=new THREE.WebGLRenderer({alpha:true,antialias:true,powerPreference:'low-power'});}catch{return;}
  renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.6));renderer.setClearColor(0,0);el.appendChild(renderer.domElement);
  const scene=new THREE.Scene();const camera=new THREE.PerspectiveCamera(38,1,.1,100);camera.position.z=8.5;
  const group=new THREE.Group();scene.add(group);
  const geom=new THREE.TorusGeometry(1.7,.38,36,140);
  const mat=new THREE.MeshPhysicalMaterial({color:0x6cb8ff,metalness:.55,roughness:.19,clearcoat:1,clearcoatRoughness:.12});
  const ring=new THREE.Mesh(geom,mat);ring.rotation.set(.72,.4,.25);group.add(ring);
  const second=new THREE.Mesh(new THREE.TorusGeometry(1.42,.16,24,120),new THREE.MeshStandardMaterial({color:0xffd45e,metalness:.7,roughness:.2}));second.rotation.set(-.45,1,.5);group.add(second);
  scene.add(new THREE.AmbientLight(0xd9efff,2));
  [[0xeaf6ff,9,4,5,4],[0x6ac2ff,14,-5,-2,2],[0xffffff,7,0,5,-3]].forEach(([color,intensity,x,y,z])=>{const l=new THREE.PointLight(color,intensity,35);l.position.set(x,y,z);scene.add(l);});
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');let pointer={x:0,y:0};
  const onPointer=e=>{pointer.x=(e.clientX/window.innerWidth-.5)*.22;pointer.y=(e.clientY/window.innerHeight-.5)*.12;};
  window.addEventListener('pointermove',onPointer,{passive:true});
  const resize=()=>{const {width,height}=el.getBoundingClientRect();renderer.setSize(width,height);camera.aspect=width/Math.max(height,1);camera.updateProjectionMatrix();};
  const observer=new ResizeObserver(resize);observer.observe(el);resize();
  const intersection=new IntersectionObserver(([entry])=>{active=entry.isIntersecting;});intersection.observe(el);
  const render=t=>{frame=requestAnimationFrame(render);if(!active||document.hidden)return;if(!reduced.matches){group.rotation.y=Math.sin(t*.00016)*.25+pointer.x;group.rotation.z=Math.sin(t*.00012)*.08;group.position.y=Math.sin(t*.0007)*.08+pointer.y;}renderer.render(scene,camera);};frame=requestAnimationFrame(render);
  return()=>{cancelAnimationFrame(frame);observer.disconnect();intersection.disconnect();window.removeEventListener('pointermove',onPointer);scene.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});renderer.dispose();el.replaceChildren();};
 },[]);
 return <div className="sculpture" ref={ref} aria-hidden="true"/>;
}
