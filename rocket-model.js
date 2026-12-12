// A tiny 3D model. X runs down the fuselage toward the nose, Y is down
// and Z faces the camera. Project into a small supersampled texture so the
// pitch canvas stays 2D, including on machines without hardware acceleration.
const tau=2*Math.PI;
const scale=4,width=48*scale,height=38*scale;
const white=[222,239,250],silver=[146,179,204],steel=[60,77,104],dark=[28,39,63];
const copper=[255,133,57],gold=[255,213,113],glass=[23,104,147],ice=[80,222,246];
const vertices=[],faces=[];
const point=(...xyz)=>vertices.push(xyz)-1;
function quad(a,b,c,d,color) {
  faces.push([a,b,c,color],[a,c,d,color]);
}

// A series of elliptical cross sections, with paint assigned per panel.
function lathe(y,z,rings,paint) {
  const n=24;
  let prev;
  for (const [i,[x,r,span=r]] of rings.entries()) {
    const row=Array.from({length:n},(_,j)=>point(x,y+r*Math.cos(tau*j/n),z+span*Math.sin(tau*j/n)));
    if (prev) for (let j=0;j<n;j++) {
      const next=(j+1)%n;
      quad(prev[j],prev[next],row[next],row[j],paint(i-1,Math.cos(tau*(j+.5)/n)));
    }
    prev=row;
  }
}

// Ceramic heat shield, metal engine collar, contrasting belly and nose cap.
lathe(0,0,[[-17,0],[-17,3.9],[-14,3.3],[-13.5,4.4],[-12,4.5],[-11,4.6],
  [-9,4.8],[-6,5],[1,5.45],[9,4.45],[14,2.95],[17.5,1.7],[21,0]],(i,down)=>{
  if (i<6) return [ice,steel,dark,silver,dark,copper][i];
  if (i===11) return steel;
  if (down>.67) return i===8 ? steel : dark;
  if (down>.42) return copper;
  return i===6 ? silver : white;
});
// Raised, faceted cockpit with a dark frame and blue glazing.
lathe(-3.55,0,[[-5,0],[-2,2.8,3.6],[2,3.25,3.9],[6,2.9,3.3],[11,.6,1],[12,0]],
  (i,down)=>i===0 || i===4 || down>-.15 ? dark : down<-.89 ? ice : glass);

function fin(axis,outline,color,back) {
  const row=side=>outline.map(([x,r])=>axis ? point(x,side*.56,r*axis) : point(x,-r,side*.55));
  const a=row(-1),b=row(1);
  quad(...a,color);quad(...b,back);
  for (let i=0;i<4;i++) {
    const j=(i+1)%4;
    quad(a[i],b[i],b[j],a[j],silver);
  }
}
fin(0,[[-14,3],[-16,12],[-12,12],[-3,3]],copper,copper);
for (const side of [-1,1]) {
  fin(side,[[-12,3],[-16,13],[-9,13],[6,3]],white,steel);
  fin(side,[[-16,13],[-17,15],[-12,15],[-9,13]],copper,gold);
  lathe(0,9.5*side,[[-16,0],[-16,1.6],[-13.5,1.7],[-11.8,1.7],[-5,1.3],[-2,0]],
    i=>[ice,dark,copper,silver,white][i]);
}

// Rasterize with a depth buffer. Near fins can eclipse the canopy and
// far-side boosters disappear behind the hull during a real axial roll.
function triangle(pixels,depth,a,b,c,color) {
  const [x,y,z]=a;
  const bx=b[0]-x,by=b[1]-y,bz=b[2]-z,cx=c[0]-x,cy=c[1]-y,cz=c[2]-z;
  const nz=bx*cy-by*cx;
  if (Math.abs(nz)<.001) return;
  const nx=by*cz-bz*cy,ny=bz*cx-bx*cz;
  const norm=Math.sign(nz)/Math.hypot(nx,ny,nz);
  const light=.49+.68*Math.max(0,(-.29*nx-.76*ny+.58*nz)*norm);
  const spec=86*Math.max(0,(-.16*nx-.43*ny+.888*nz)*norm)**18;
  const r=color[0]*light+spec,g=color[1]*light+spec,blue=color[2]*light+spec+9;
  const x0=Math.max(0,Math.ceil(Math.min(x,b[0],c[0])));
  const x1=Math.min(width-1,Math.floor(Math.max(x,b[0],c[0])));
  const y0=Math.max(0,Math.ceil(Math.min(y,b[1],c[1])));
  const y1=Math.min(height-1,Math.floor(Math.max(y,b[1],c[1])));
  for (let j=y0;j<=y1;j++) for (let i=x0;i<=x1;i++) {
    const u=((i-x)*cy-(j-y)*cx)/nz;
    const v=((j-y)*bx-(i-x)*by)/nz;
    if (u<0 || v<0 || u+v>1) continue;
    const k=j*width+i,dist=z+u*bz+v*cz;
    if (dist<=depth[k]) continue;
    depth[k]=dist;
    const p=4*k;
    pixels[p]=r;pixels[p+1]=g;pixels[p+2]=blue;pixels[p+3]=255;
  }
}

// The nose banks toward the viewer on approach and away on departure.
// One camera path per axial turn keeps the texture atlas one-dimensional.
export function rollCamera(roll) {
  const turn=Math.sin(roll), crest=Math.sin(roll/2)**2;
  return {bank:.64*turn+.16*crest, depth:.20*crest+.18*turn};
}

export function renderHull(roll,{bank=0,depth:offset=0}={}) {
  const angle=roll-.82,cos=Math.cos(angle),sin=Math.sin(angle);
  const forward=.985*Math.cos(bank)+.173*Math.sin(bank);
  const toward=.985*Math.sin(bank)-.173*Math.cos(bank);
  const distance=132*(1-offset);
  // Roll about the long axis, then rotate the hull and nozzles together
  // about the vertical through the pitch pin. The origin never moves.
  function project(x,y,z) {
    const up=y*cos-z*sin,across=y*sin+z*cos;
    const zView=across*forward+x*toward;
    const perspective=distance/(distance-zView);
    return [(x*forward-across*toward)*perspective,up*perspective,zView];
  }
  const screen=vertices.map(v=>{
    const [x,y,z]=project(...v);
    return [width/2+scale*x,height/2+scale*y,scale*z];
  });
  const pixels=new Uint8ClampedArray(width*height*4);
  const depth=new Float32Array(width*height).fill(-Infinity);
  for (const [a,b,c,color] of faces) triangle(pixels,depth,screen[a],screen[b],screen[c],color);
  const engines=[project(-17,0,0),project(-16,0,9.5),project(-16,0,-9.5)];
  return {pixels,width,height,engines};
}

// Generate each orientation once, on demand. The atlas has a fixed limit
// and no frame is rebuilt while singing a steady note.
const views=new Map();
export function rocketView(roll) {
  const count=72;
  const index=(Math.round(roll*count/tau)%count+count)%count;
  if (!views.has(index)) {
    const angle=index*tau/count;
    const {pixels,engines}=renderHull(angle,rollCamera(angle));
    const canvas=document.createElement('canvas');
    canvas.width=width;canvas.height=height;
    canvas.getContext('2d').putImageData(new ImageData(pixels,width,height),0,0);
    views.set(index,{canvas,engines,w:width/scale,h:height/scale});
  }
  return views.get(index);
}
