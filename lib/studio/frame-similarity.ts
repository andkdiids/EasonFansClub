import sharp from 'sharp'
/** Advisory dHash on a neutral alpha background, never an automatic rejection or account action. */
export async function framePerceptualHash(bytes:Buffer){
 const pixels=await sharp(bytes,{failOn:'error',limitInputPixels:2048*2048}).flatten({background:'#808080'}).resize(9,8,{fit:'fill'}).greyscale().raw().toBuffer()
 let hash=BigInt(0);for(let y=0;y<8;y++)for(let x=0;x<8;x++)hash=(hash<<BigInt(1))|BigInt(pixels[y*9+x]>pixels[y*9+x+1]?1:0)
 return hash.toString(16).padStart(16,'0')
}
export function frameHashDistance(a:string,b:string){if(!/^[a-f0-9]{16}$/.test(a)||!/^[a-f0-9]{16}$/.test(b))return 65;let bits=BigInt('0x'+a)^BigInt('0x'+b),count=0;while(bits){bits&=bits-BigInt(1);count++}return count}
