/** Reproduce the application PNG and macOS ICNS: white orb, gray glasses, mist-blue eyes. */
import sharp from 'sharp'
import { readFile, writeFile } from 'node:fs/promises'
const directory=new URL('../resources/',import.meta.url)
const source=await readFile(new URL('blue-eye-orb.svg',directory))
await sharp(source).png().toFile(new URL('white-orb.png',directory).pathname)
const chunks=[]
for(const [type,size] of [['icp4',16],['icp5',32],['icp6',64],['ic07',128],['ic08',256],['ic09',512],['ic10',1024]]){
 const png=await sharp(source).resize(size,size).png().toBuffer()
 const header=Buffer.alloc(8);header.write(type,0);header.writeUInt32BE(8+png.length,4);chunks.push(header,png)
}
const header=Buffer.alloc(8);header.write('icns',0);header.writeUInt32BE(8+chunks.reduce((sum,b)=>sum+b.length,0),4)
await writeFile(new URL('white-orb.icns',directory),Buffer.concat([header,...chunks]))
console.info('Blue eye orb application PNG and ICNS rendered.')
