const QR=require('qrcode');const fs=require('fs');const {execFileSync}=require('child_process');
const d=JSON.parse(fs.readFileSync(process.argv[2]));const out=process.argv[3];
(async()=>{for(const [k,v] of Object.entries(d.tickets)){const png=`${out}/${k}.png`;await QR.toFile(png,v.qr,{width:480,margin:4});
execFileSync('ffmpeg',['-y','-loglevel','error','-loop','1','-i',png,'-vf','scale=640:480:force_original_aspect_ratio=decrease,pad=640:480:(ow-iw)/2:(oh-ih)/2:white,format=yuv420p','-t','3','-r','10',`${out}/${k}.y4m`]);}
console.log('ok');})();
