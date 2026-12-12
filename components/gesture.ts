export function axis(x0: number,y0: number) {
  const x=Math.abs(x0),y=Math.abs(y0);
  return Math.max(x,y)<9?"pending":x>y*1.35?"horizontal":y>=x||Math.max(x,y)>=22?"vertical":"pending";
}
export function preview(index: number,dx: number,width: number,count: number,ready: (index: number)=>boolean) {
  if (width<=0||!dx) return index;
  const step=dx<0?1:-1, next=index+step;
  return next>=0&&next<count&&ready(next)?index+step*Math.min(1,Math.abs(dx)/width):index;
}
export function target(index: number,position: number,width: number,velocityX: number) {
  const step=Math.sign(position-index), f=Math.abs(position-index), v=-velocityX*step;
  return width>0&&step&&((f>=.29&&(f>=.55||v>-.45))||(v>=.48&&f*width>=24))?index+step:index;
}
export function velocity(samples: readonly {x:number;t:number}[], time:number) {
  const last=samples.at(-1);
  if (!last||time-last.t>=90) return 0;
  const first=samples.find(point=>last.t-point.t>=16&&last.t-point.t<=80);
  return first?(last.x-first.x)/(last.t-first.t):0;
}
type Bounds={x:number;width:number};
export function indicator(bounds: readonly Bounds[],p:number) {
  if (!bounds.length) return undefined;
  const n=Math.max(0,Math.min(p,bounds.length-1)), i=Math.floor(n);
  const left=bounds[i],right=bounds[Math.ceil(n)],f=n-i;
  return {x:left.x+(right.x-left.x)*f,width:left.width+(right.width-left.width)*f};
}
