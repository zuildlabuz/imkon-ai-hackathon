import {BufferAttribute, DirectionalLight, HemisphereLight, OrthographicCamera, Scene, Vector3, WebGLRenderer} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {compactFacialMesh, createFacialRig} from './sign-face.js';
import {createSignRig} from './sign-rig.js';

function disposeModel(model) {
  const textures = new Set();
  model?.traverse(node => {
    if (!node.isMesh) return;
    node.geometry.dispose();
    node.skeleton?.dispose();
    for (const material of [node.material].flat()) {
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
      material.dispose();
    }
  });
  for (const map of textures) {
    map.dispose();
    map.image?.close?.();
  }
}

// Use the original texture atlases and tangent-space detail. Skin and
// eye masks follow the skinned geometry, including fingers in front of hair.
function finishMaterials(model) {
  model.traverse(mesh=>{
    if(!mesh.isSkinnedMesh)return;
    compactFacialMesh(mesh);
    const {geometry,material,skeleton}=mesh;
    if(material.name==='Hair'){
      // Hair cards and eyelashes carry partial coverage in their original atlas.
      material.roughness=.9;
      material.alphaTest=.08;
      material.transparent=true;
      material.depthWrite=false;
      material.forceSinglePass=true;
      mesh.renderOrder=1;
      return;
    }
    const {skinIndex,skinWeight,position}=geometry.attributes;
    const masks=new Float32Array(skinIndex.count*4);
    const p=new Vector3();
    for(let i=0;i<skinIndex.count;i++){
      // Pigmentation follows the model's original bind-space features.
      if(material.name==='Head'){
        p.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld);
        if(p.z>.015){
          const x=Math.abs(p.x);
          masks[4*i+2]=Math.exp(-((x/.025)**2)-((p.y-1.550)/.008)**2);
          masks[4*i+3]=Math.exp(-(((x-.043)/.024)**2)-((p.y-1.588)/.018)**2);
        }
      }
      for(let j=0;j<4;j++){
        const weight=skinWeight.getComponent(i,j);
        if(!weight)continue;
        const bone=skeleton.bones[skinIndex.getComponent(i,j)].name;
        if(bone==='LeftEye'||bone==='RightEye')masks[i*4+1]+=weight;
        else if(material.name==='Head'||/Hand|ForeArm/.test(bone))masks[i*4]+=weight;
      }
    }
    geometry.setAttribute('surfaceMask',new BufferAttribute(masks,4));
    material.roughness=.78;
    material.onBeforeCompile=shader=>{
      shader.vertexShader='attribute vec4 surfaceMask; varying vec4 vSurface;\n'+shader.vertexShader
        .replace('#include <begin_vertex>','#include <begin_vertex>\n vSurface=surfaceMask;');
      shader.fragmentShader='varying vec4 vSurface;\n'+shader.fragmentShader
        .replace('#include <map_fragment>',`
          #include <map_fragment>
          vec3 albedo=diffuseColor.rgb;
          float warm=smoothstep(.009,.059,albedo.r-albedo.b);
          float skin=warm*clamp(vSurface.x,0.,1.);
          float eye=clamp(vSurface.y,0.,1.);
          // Lift warm midtones while retaining eyebrows, lips and skin detail.
          vec3 lifted=pow(max(albedo,vec3(.0001)),vec3(.84,.81,.78))*vec3(1.20,1.22,1.39);
          lifted*=mix(vec3(1.),vec3(1.04,.78,.83),vSurface.z);
          lifted*=mix(vec3(1.),vec3(1.08,.89,.94),vSurface.w);
          diffuseColor.rgb=mix(albedo,lifted,skin);
        `)
        .replace('#include <roughnessmap_fragment>',`
          #include <roughnessmap_fragment>
          roughnessFactor=mix(roughnessFactor,.62-.17*vSurface.z,skin);
          roughnessFactor=mix(roughnessFactor,.34,eye);
        `)
        .replace('#include <opaque_fragment>',`
          // Warm scattered fill on grazing skin, with a small, directional
          // corneal catchlight confined to the actual eyeball surfaces.
          float rim=1.-max(0.,dot(normal,normalize(vViewPosition)));
          outgoingLight+=skin*diffuseColor.rgb*vec3(.085,.036,.025)*rim;
          vec3 eyeLight=normalize(vec3(-.21,.27,1.));
          outgoingLight+=eye*vec3(.48,.53,.58)*pow(max(0.,dot(normal,eyeLight)),260.);
          #include <opaque_fragment>
        `);
    };
  });
}

function cropAtWaist(model,rig) {
  const origin=model.getObjectByName('LeftArm').getWorldPosition(new Vector3());
  const waist=origin.y-1.27*rig.shoulderWidth;
  // Use the bind pose so a low hand always remains opaque. A soft falloff on
  // the torso keeps the edge independent of the jacket's triangle layout.
  model.traverse(mesh=>{
    if(!mesh.isSkinnedMesh || mesh.material.name!=='Body')return;
    const {geometry,material}=mesh;
    const {position,skinIndex,skinWeight}=geometry.attributes;
    const point=new Vector3(), colors=new Float32Array(4*position.count).fill(1);
    let changed=false,visible=false;
    for(let i=0;i<position.count;i++){
      point.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld);
      let t=(point.y-waist)/(.25*rig.shoulderWidth);
      if(t<1 && Math.abs(point.x-rig.center.x)>.8*rig.shoulderWidth)for(let j=0;j<4;j++){
        if(skinWeight.getComponent(i,j)<.05)continue;
        const name=mesh.skeleton.bones[skinIndex.getComponent(i,j)].name;
        if(/Arm|Hand/.test(name)){t=1;break;}
      }
      t=Math.max(0,Math.min(1,t));
      colors[i*4+3]=t*t*(3-2*t);
      visible ||= t>0;
      changed ||= t<1;
    }
    if(!visible)mesh.visible=false;
    else if(changed){
      geometry.setAttribute('color',new BufferAttribute(colors,4));
      material.vertexColors=true;
      material.transparent=true;
      material.alphaTest=.008;
      material.forceSinglePass=true;
    }
  });
}

// One renderer for the whole conversation. The player schedules visible frames,
// and the camera keeps a single framing throughout a sign.
export async function createAvatar(canvas, signal) {
  const response = await fetch('/vision/avatar/signer.glb',{signal});
  if (!response.ok) throw Error('3D model yuklanmadi.');
  const buffer = await response.arrayBuffer();
  signal.throwIfAborted();
  const {scene:model} = await new GLTFLoader().parseAsync(buffer,'');
  let renderer,key;
  function dispose() {
    disposeModel(model);
    key?.shadow.dispose();
    renderer?.dispose();
    renderer?.forceContextLoss();
  }
  try {
    signal.throwIfAborted();
    const rig = createSignRig(model);
    // Keep lower-body geometry out of the shot even when a very wide or
    // high sign requires extra camera room. Arms and hands remain independent.
    cropAtWaist(model,rig);
    finishMaterials(model);
    const express=createFacialRig(model);
    express(null,0);
    const scene = new Scene();
    const light = (color,intensity,x,y,z) => {
      const lamp = new DirectionalLight(color,intensity);
      lamp.position.set(x,y,z);
      lamp.target.position.copy(rig.center);
      lamp.position.add(rig.center);
      scene.add(lamp,lamp.target);
      return lamp;
    };
    scene.add(model,new HemisphereLight(0xf4f7ff,0xffe6d7,1.28));
    key=light(0xfff6ec,2.12,-2.85,2.2,4);
    // A cropped, soft shadow is enough to distinguish the overlapping digits
    // without a full-scene shadow pass for every light.
    key.castShadow=true;
    Object.assign(key.shadow.camera,{left:-.56,right:.56,top:.55,bottom:-.55,near:3.5,far:6});
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.mapSize.set(768,768);
    key.shadow.normalBias=.0011;
    key.shadow.bias=-.00034;
    key.shadow.radius=3.4;
    key.shadow.intensity=.48;
    model.traverse(node=>{
      if(!node.isMesh||!node.visible)return;
      node.receiveShadow=true;
      node.castShadow=['Head','Body','Hair'].includes(node.material.name);
    });
    light(0xe2eeff,.87,3,.55,2);
    light(0xe2f0ff,2.1,1,3,-3);
    const camera = new OrthographicCamera(-1,1,1,-1,.01,8);
    camera.position.copy(rig.center);
    camera.position.z += 3;
    renderer = new WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'low-power'});
    renderer.shadowMap.enabled=true;
    renderer.setClearColor(0,0);
    let ratio=1, zoom, pixelWidth, pixelHeight;
    function frame() {
      const {width,height}=rig.framing;
      const target=Math.max(height,width/ratio)*rig.shoulderWidth/2;
      if (target===zoom) return;
      zoom=target;
      camera.top=zoom;camera.bottom=-zoom;
      camera.left=-zoom*ratio;camera.right=zoom*ratio;
      camera.updateProjectionMatrix();
    }
    function resize({width:w,height:h,pixelRatio}) {
      if (!w||!h) return;
      const resolution=Math.min(2,Math.max(1.25,pixelRatio),1440/w,1080/h);
      const width=Math.round(w*resolution),height=Math.round(h*resolution);
      // ResizeObserver reports the initial size again after attachment.
      const resized=width!==pixelWidth || height!==pixelHeight;
      if (!resized && ratio===w/h) return;
      ratio=w/h;
      zoom=undefined;
      frame();
      if (resized) {
        pixelWidth=width;
        pixelHeight=height;
        renderer.setSize(width,height,false);
      }
      renderer.render(scene,camera);
    }
    function draw(motion,time,blend=1) {
      rig.pose(motion,time,blend);
      express(motion,time,blend);
      frame();
      renderer.render(scene,camera);
    }
    return {draw,resize,dispose};
  } catch(error) {
    dispose();
    throw error;
  }
}
