/* Small, dependency-free camera and hit-region calculations. No game or account state. */
globalThis.FarmViewMath=Object.freeze({
  clamp(value,min,max){return Math.max(min,Math.min(max,value));},
  direction(yaw,tilt){
    return {x:Math.sin(yaw)*Math.cos(tilt),y:Math.sin(tilt),z:Math.cos(yaw)*Math.cos(tilt)};
  },
  polygonBounds(points){
    if(points.length<3||points.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)))return null;
    const left=Math.min(...points.map(p=>p.x)),top=Math.min(...points.map(p=>p.y));
    const width=Math.max(...points.map(p=>p.x))-left,height=Math.max(...points.map(p=>p.y))-top;
    if(width<1||height<1)return null;
    return {left,top,width,height,clip:points.map(p=>`${(p.x-left)/width*100}% ${(p.y-top)/height*100}%`).join(',')};
  },
  viewArea(stage,width){
    const pad=width<650?8:20,side=Math.min(width>=1000?60:20,stage.width*.06);
    return {left:stage.left+side,right:stage.right-side,top:stage.top+pad,bottom:Math.max(stage.top+pad+60,stage.bottom-62)};
  }
});
