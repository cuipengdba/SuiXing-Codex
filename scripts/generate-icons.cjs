const {PNG}=require('pngjs'),fs=require('fs');
const shape=[
 ['#11494a',[[0,0],[100,0],[100,100],[0,100]]],
 ['#0a3c40',[[22,54],[38,45],[78,24],[100,46],[100,100],[62,100],[46,81]]],
 ['#ebfffa',[[17,46],[79,21],[80,23],[60,81],[57,82],[43,59],[17,49]]],
 ['#48d9b4',[[17,46],[79,21],[80,22],[42,58],[17,49]]],
 ['#16a48e',[[42,58],[49,52],[59,55],[56,80]]],
 ['#fff',[[35,55],[68,33],[42,59]]],
];
const inside=(x,y,p)=>{let r=false;for(let i=0,j=p.length-1;i<p.length;j=i++){
 const [a,b]=p[i],[c,d]=p[j];if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)r=!r;
}return r};
for(const n of [180,192,512]){
const png=new PNG({width:n,height:n});
for(let y=0;y<n;y++)for(let x=0;x<n;x++){
 let rgb=[0,0,0];
 for(let u=0;u<3;u++)for(let v=0;v<3;v++){
 const c=shape.findLast(([,p])=>inside((x+(u+.5)/3)*100/n,(y+(v+.5)/3)*100/n,p))[0];
 for(let i=0;i<3;i++)rgb[i]+=parseInt(c.slice(i*2+1,i*2+3),16);
 }
 png.data.set([...rgb.map(t=>Math.round(t/9)),255],(y*n+x)*4);
}
fs.writeFileSync('public/icon-'+n+'.png',PNG.sync.write(png));
}
