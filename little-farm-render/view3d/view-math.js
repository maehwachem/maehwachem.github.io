/* Dependency-free projection and software depth-buffer calculations. No game or account state. */
globalThis.FarmViewMath=Object.freeze({
  walkable(x,z,obstacles,bounds,radius=.23){
    return x>=bounds.left&&x<=bounds.right&&z>=bounds.back&&z<=bounds.front&&!obstacles.some(o=>x>o.left-radius&&x<o.right+radius&&z>o.back-radius&&z<o.front+radius);
  },
  walkPath(start,end,obstacles,bounds){
    const step=.25,cols=Math.floor((bounds.right-bounds.left)/step)+1,rows=Math.floor((bounds.front-bounds.back)/step)+1;
    const point=id=>({x:bounds.left+id%cols*step,z:bounds.back+Math.floor(id/cols)*step});
    const valid=id=>id>=0&&id<cols*rows&&this.walkable(point(id).x,point(id).z,obstacles,bounds);
    const nearest=p=>{
      const cx=Math.round((p.x-bounds.left)/step),cz=Math.round((p.z-bounds.back)/step);
      for(let radius=0;radius<20;radius++)for(let dz=-radius;dz<=radius;dz++)for(let dx=-radius;dx<=radius;dx++){
        if(Math.max(Math.abs(dx),Math.abs(dz))!==radius)continue;
        const x=cx+dx,z=cz+dz,id=z*cols+x;if(x>=0&&x<cols&&z>=0&&z<rows&&valid(id))return id;
      }
      return -1;
    };
    const from=nearest(start),to=nearest(end);if(from<0||to<0)return [];
    const previous=new Int32Array(cols*rows).fill(-2),queue=[from];previous[from]=-1;
    for(let head=0;head<queue.length&&previous[to]===-2;head++){
      const id=queue[head],x=id%cols,z=Math.floor(id/cols);
      for(const next of [x>0?id-1:-1,x<cols-1?id+1:-1,z>0?id-cols:-1,z<rows-1?id+cols:-1])if(valid(next)&&previous[next]===-2){previous[next]=id;queue.push(next);}
    }
    if(previous[to]===-2)return [];
    const path=[];for(let id=to;id!==-1;id=previous[id])path.push(point(id));path.reverse();
    const compact=path.filter((p,i)=>i===0||i===path.length-1||((p.x-path[i-1].x)!==(path[i+1].x-p.x))||((p.z-path[i-1].z)!==(path[i+1].z-p.z)));
    const segmentFree=(a,b)=>{const n=Math.ceil(Math.hypot(a.x-b.x,a.z-b.z)/.08);for(let i=0;i<=n;i++)if(!this.walkable(a.x+(b.x-a.x)*i/Math.max(1,n),a.z+(b.z-a.z)*i/Math.max(1,n),obstacles,bounds))return false;return true;};
    if(compact.length&&segmentFree(start,compact[0]))compact.unshift({x:start.x,z:start.z});
    if(compact.length&&segmentFree(compact[compact.length-1],end))compact.push({x:end.x,z:end.z});
    return compact;
  },
  paintTriangle(pixels,depth,width,height,face,writeDepth=true){
    const [ax,ay,bx,by,cx,cy]=face.xy,[az,bz,cz]=face.z;
    const area=(bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
    if(!Number.isFinite(area)||Math.abs(area)<1e-8)return;
    const dx=((bz-az)*(cy-ay)-(cz-az)*(by-ay))/area;
    const dy=((bx-ax)*(cz-az)-(cx-ax)*(bz-az))/area;
    const start=Math.max(0,Math.ceil(Math.min(ay,by,cy)-.5)),end=Math.min(height-1,Math.floor(Math.max(ay,by,cy)-.5));
    const points=[[ax,ay],[bx,by],[cx,cy]],alpha=face.alpha;
    const rgb=Number.parseInt(face.color.slice(1),16),red=rgb>>16&255,green=rgb>>8&255,blue=rgb&255;
    for(let y=start;y<=end;y++){
      const py=y+.5,crossings=[];
      for(let edge=0;edge<3;edge++){
        const a=points[edge],b=points[(edge+1)%3];
        if(py>=Math.min(a[1],b[1])&&py<Math.max(a[1],b[1]))crossings.push(a[0]+(py-a[1])*(b[0]-a[0])/(b[1]-a[1]));
      }
      if(crossings.length!==2)continue;
      const left=Math.max(0,Math.ceil(Math.min(...crossings)-.5)),right=Math.min(width-1,Math.floor(Math.max(...crossings)-.5));
      let z=az+dx*(left+.5-ax)+dy*(py-ay),index=y*width+left;
      for(let x=left;x<=right;x++,index++,z+=dx){
        if(z>depth[index]+1e-7)continue;
        const offset=index*4;
        if(alpha>=.99){pixels[offset]=red;pixels[offset+1]=green;pixels[offset+2]=blue;}
        else{pixels[offset]=red*alpha+pixels[offset]*(1-alpha);pixels[offset+1]=green*alpha+pixels[offset+1]*(1-alpha);pixels[offset+2]=blue*alpha+pixels[offset+2]*(1-alpha);}
        pixels[offset+3]=255;if(writeDepth)depth[index]=z;
      }
    }
  },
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
