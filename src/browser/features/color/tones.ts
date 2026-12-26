// [INPUT] 浏览器计算的 CSS 颜色。
// [OUTPUT] 可复用的本地颜色解析、亮度与深色调色规则。
// [POS] 页面取样与视口中的颜色匹配共用。广色域只处理单个 CSS 色值。
// [PROTOCOL] 缓存有上限，不读取网页图片或向外发送数据。
export type RGBA = readonly [number,number,number,number];
const clear:RGBA=[0,0,0,0];
const empty="rgba(0, 0, 0, 0)";
export const luminance=([r,g,b]:RGBA)=>r*.2126+g*.7152+b*.0722;
export const spread=([r,g,b]:RGBA)=>Math.max(r,g,b)-Math.min(r,g,b);

export function createParser() {
  const cache=new Map<string,RGBA>();
  let pixel:OffscreenCanvasRenderingContext2D|null|undefined;
  return (css:string):RGBA=>{
    if (!css || css===empty || css==="transparent") return clear;
    const saved=cache.get(css);
    if (saved) return saved;
    const rgb=/^rgba?\((.+)\)$/.exec(css);
    let result:RGBA;
    if (rgb) {
      const [r,g,b,a=1]=rgb[1].split(",").map(Number);
      result=[r,g,b,a];
    } else {
      // 现代站点也常以 oklch 或 Display P3 定义配色。仅转换 CSS 颜色，不读取图片。
      pixel??=new OffscreenCanvas(1,1).getContext("2d",{willReadFrequently:true});
      if (!pixel) return clear;
      pixel.clearRect(0,0,1,1);
      pixel.fillStyle=css;
      pixel.fillRect(0,0,1,1);
      const [r,g,b,a]=pixel.getImageData(0,0,1,1).data;
      result=[r,g,b,a/255];
    }
    if (cache.size<512) cache.set(css,result);
    return result;
  };
}

export function surface(color:RGBA,base:boolean) {
  const light=luminance(color);
  if (color[3]<.6 || light<145 || spread(color)>54) return;
  if (base || light>=253) return "paper";
  return light>=228 ? "key" : "line";
}

export function ink(color:RGBA) {
  const light=luminance(color);
  if (color[3]<.5 || light>=170) return;
  if (spread(color)<22) return light<66?"ink":light<112?"body":"muted";
  // 沿原色到白色的直线提亮，三个通道按同一比例混合，不旋转色相。
  const amount=(155-light)/(255-light);
  if (amount<=0) return;
  return "#"+color.slice(0,3).map(n=>Math.round(n+(255-n)*amount).toString(16).padStart(2,"0")).join("");
}
