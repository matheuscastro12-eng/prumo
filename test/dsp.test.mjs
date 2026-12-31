import '../src/dsp.js';
const D = globalThis.DSP, fs = 48000, TAU = 2*Math.PI; let fail=0;
const ok=(n,c,v)=>{console.log((c?'OK   ':'FALHA'),n,v??'');if(!c)fail++;};
const biq=(x,b,a)=>{const y=new Float32Array(x.length);let x1=0,x2=0,y1=0,y2=0;for(let i=0;i<x.length;i++){const v=b[0]*x[i]+b[1]*x1+b[2]*x2-a[1]*y1-a[2]*y2;x2=x1;x1=x[i];y2=y1;y1=v;y[i]=v;}return y;};
const lp=(fc,Q=.7071)=>{const w=TAU*fc/fs,al=Math.sin(w)/2/Q,c=Math.cos(w),a0=1+al;return[[(1-c)/2/a0,(1-c)/a0,(1-c)/2/a0],[1,-2*c/a0,(1-al)/a0]];};
const hp=(fc,Q=.7071)=>{const w=TAU*fc/fs,al=Math.sin(w)/2/Q,c=Math.cos(w),a0=1+al;return[[(1+c)/2/a0,-(1+c)/a0,(1+c)/2/a0],[1,-2*c/a0,(1-al)/a0]];};
const pk=(f0,g,Q)=>{const A=10**(g/40),w=TAU*f0/fs,al=Math.sin(w)/2/Q,c=Math.cos(w),a0=1+al/A;return[[(1+al*A)/a0,-2*c/a0,(1-al*A)/a0],[1,-2*c/a0,(1-al/A)/a0]];};
const resp=([b,a],f)=>{const w=TAU*f/fs,z=(c)=>[c[0]+c[1]*Math.cos(w)+c[2]*Math.cos(2*w),-c[1]*Math.sin(w)-c[2]*Math.sin(2*w)];const[n,m]=[z(b),z(a)],d=m[0]**2+m[1]**2;return[(n[0]*m[0]+n[1]*m[1])/d,(n[1]*m[0]-n[0]*m[1])/d];};
const del=(x,d)=>{const y=new Float32Array(x.length);y.set(x.subarray(0,x.length-d),d);return y;};
let s=7;const rnd=()=>{s=(s*1664525+1013904223)>>>0;return s/2**32-.5;};
const N=1<<19, pink=D.pinkNoise(fs,N,20,20000,99);
ok('ruído RMS -18 dBFS',Math.abs(20*Math.log10(D.rms(pink))+18)<.1,20*Math.log10(D.rms(pink)));
const run=(mic,ref,delay,tau=Infinity)=>{const r=new D.Ring(1<<19),t=new D.DualFFT(fs);t.tau=tau;t.reset(delay);for(let i=0;i+4096<=mic.length;i+=4096){r.push(mic.subarray(i,i+4096),ref.subarray(i,i+4096));t.update(r);}return t;};
{ // sistema conhecido: HP 80, pico +6 em 1k, -> atraso 617 amostras + ruído -50
 const F=[hp(80),pk(1000,6,2)];let y=pink;for(const q of F)y=biq(y,...q);y=del(y,617);for(let i=0;i<N;i++)y[i]+=rnd()*.001;
 const f=D.findDelay(y.subarray(N-(1<<18)),pink.subarray(N-(1<<18)),fs);ok('atraso 617',Math.abs(f.delay-617)<.6&&f.ok&&f.sign>0,[f.delay,f.ratio]);
 const c=run(y,pink,617).curve(24);let em=0,ep=0,mc=1;D.GRID.forEach((g,i)=>{if(g<25||g>18000)return;let h=[1,0];for(const q of F){const r=resp(q,g);h=[h[0]*r[0]-h[1]*r[1],h[0]*r[1]+h[1]*r[0]];}
  const e=Math.abs(c.mag[i]-20*Math.log10(Math.hypot(...h))),p=Math.abs(D.wrap(c.ph[i]-Math.atan2(h[1],h[0])))*57.3;em=Math.max(em,e);ep=Math.max(ep,p);mc=Math.min(mc,c.coh[i]);});
 ok('TF magnitude erro máx < 0.5 dB',em<.5,em);ok('TF fase erro máx < 4°',ep<4,ep);ok('coerência > .97',mc>.97,mc);
 const inv=y.map(v=>-v),fi=D.findDelay(inv.subarray(N-(1<<18)),pink.subarray(N-(1<<18)),fs);ok('polaridade invertida detectada',fi.sign<0,fi.delay);
 const cc=run(y,pink,617+300).curve(24);const ih=D.GRID.findIndex(x=>x>8000);ok('coerência cai no agudo com atraso errado',cc.coh[ih]<c.coh[ih],[cc.coh[ih],c.coh[ih]]);
}
{ // ruído de fundo -> coerência ~ 1/(1+N/S)
 const y=pink.slice();const nz=D.pinkNoise(fs,N,20,20000,4242);for(let i=0;i<N;i++)y[i]+=nz[i];const c=run(y,pink,0).curve(3);const i=D.GRID.findIndex(x=>x>3000);ok('coerência 0,5 com SNR 0 dB',Math.abs(c.coh[i]-.5)<.06,c.coh[i]);
}
{ // seno: SPL e banda
 const x=new Float32Array(1<<18);for(let i=0;i<x.length;i++)x[i]=.1*Math.sin(TAU*1000*i/fs);const r=new D.Ring(1<<19),sp=new D.Spectrum(fs);for(let i=0;i<x.length;i+=4096){r.push(x.subarray(i,i+4096),x.subarray(i,i+4096));sp.update(r);}
 const l=sp.levels();ok('1 kHz -20 dBFS A=C=Z',[l.A,l.C,l.Z,l.LAeq].every(v=>Math.abs(v+20)<.15),[l.A,l.C,l.Z,l.LAeq]);
 const b=sp.bands(3).find(q=>Math.abs(q.f-1000)<1);ok('banda 1/3 1 kHz -20',Math.abs(b.db+20)<.3,b.db);
 ok('ponderação A 100 Hz -19.1',Math.abs(D.aWeight(100)+19.1)<.1,D.aWeight(100));ok('C 31.5 -3.0',Math.abs(D.cWeight(31.5)+3)<.1);
 const r2=new D.Ring(1<<19),s2=new D.Spectrum(fs);s2.tau=5;for(let i=0;i+4096<=N;i+=4096){r2.push(pink.subarray(i,i+4096),pink.subarray(i,i+4096));s2.update(r2);}const v=s2.bands(3).filter(q=>q.f>40&&q.f<14000).map(q=>q.db);ok('rosa plano no RTA ±1.5',Math.max(...v)-Math.min(...v)<3,Math.max(...v)-Math.min(...v));
}
{ // varredura + sala exponencial RT 1.2 s
 const n=1<<18,sw=D.sweep(fs,n,20,20000),L=Math.round(2.5*fs),h=new Float64Array(1<<19),RT=1.2;h[400]=1;for(let i=1;i<L;i++)h[400+i]=.05*rnd()*2*10**(-3*i/fs/RT);
 const re=new Float64Array(1<<19),im=new Float64Array(1<<19),hi=new Float64Array(1<<19);re.set(sw);D.fft(re,im);D.fft(h,hi);for(let k=0;k<re.length;k++){const a=re[k]*h[k]-im[k]*hi[k];im[k]=re[k]*hi[k]+im[k]*h[k];re[k]=a;}D.fft(re,im,true);
 const mic=Float32Array.from(re.subarray(0,n+(1<<17)),v=>v+rnd()*2e-5),ref=new Float32Array(mic.length);ref.set(sw);
 const t=D.deconvolve(mic,ref,fs,20,20000),p=D.peakOf(t,fs,.02);ok('impulso chega em 400',Math.abs(p.delay-400)<1,[p.delay,p.ratio]);
 const a=D.acoustics(t,fs,p.delay);for(const q of a.slice(1))ok('RT '+q.fc,Math.abs((q.t20??0)-RT)<.12,[q.t20,q.t30,q.edt,q.c50,q.inr].map(v=>v==null?v:+v.toFixed(2)).join(' '));
}
{ // sub + caixa: LR24 em 100 Hz, sub atrasado 5 ms; ideal = -5 ms
 let m=biq(biq(pink,...hp(100)),...hp(100)),b=biq(biq(pink,...lp(100)),...lp(100));const A=run(del(m,480),pink,480).curve(12);
 for(const [dd,pol] of [[240,1],[-150,1],[96,-1]]){let y=del(b,480+dd);if(pol<0)y=y.map(v=>-v);const B=run(y,pink,480).curve(12),rg=D.overlapRange(A,B,0),o=D.optimizeAlign(A,B,rg[0],rg[1],0);ok(`alinhar sub ${dd/48} ms pol ${pol}`,Math.abs(o[0].delay*1000+dd/48)<.25&&o[0].pol===pol,JSON.stringify([rg.map(Math.round),o.slice(0,2)]));
  const S=D.sumTraces(A,B,o[0].delay,0,o[0].pol),i=D.GRID.findIndex(x=>x>=100);ok('  soma plana em 100 Hz',Math.abs(S.mag[i])<.6,S.mag[i]);}
}
{ // EQ
 let y=biq(biq(pink,...pk(250,7,1.5)),...pk(2500,5,3));const c=run(y,pink,0).curve(24),e=D.suggestEQ(c,{f1:80,f2:12000,low:0,high:0,max:4,maxCut:9});console.log(JSON.stringify(e));ok('EQ acha 250 e 2500',e.bands.some(b=>Math.abs(Math.log2(b.f/250))<.12&&Math.abs(b.gain+7)<1.6)&&e.bands.some(b=>Math.abs(Math.log2(b.f/2500))<.12&&Math.abs(b.gain+5)<1.6));
 const f=D.suggestEQ(run(pink,pink,0).curve(24),{f1:80,f2:12000,low:0,high:0,max:4,maxCut:9});ok('plano: nada a cortar',f.bands.length===0);
}
{ // só microfone: pico +6 em 1 kHz aparece no espectro médio; alvo passa pelos pontos
 const y=biq(pink,...pk(1000,6,2)),r=new D.Ring(1<<19),q=new D.Spectrum(fs);q.slow=Infinity;for(let i=0;i+4096<=N;i+=4096){r.push(y.subarray(i,i+4096),y.subarray(i,i+4096));q.update(r);}
 const c=q.curve(12,true),lv=D.fitLevel(c,()=>0),e=D.suggestEQ({mag:c,coh:new Float32Array(c.length).fill(1)},{f1:60,f2:14000,fn:()=>0,max:4,maxCut:9});ok('só mic: EQ acha 1 kHz -6',e.bands.length&&e.bands.some(b=>Math.abs(b.f-1000)<60&&Math.abs(b.gain+6)<1.3),JSON.stringify(e));
 let em=0;D.GRID.forEach((g,i)=>{if(g<60||g>15000)return;const h=resp(pk(1000,6,2),g);em=Math.max(em,Math.abs(c[i]-lv-20*Math.log10(Math.hypot(...h))));});ok('só mic: curva dentro de 1.5 dB',em<1.5,em);
 const P=[[31.5,6],[125,4],[1000,0],[8000,-3],[16000,-5]],f=D.pointsFn(P);ok('alvo passa pelos pontos',P.every(p=>Math.abs(f(p[0])-p[1])<1e-6)&&f(400)<=4&&f(400)>=0);
}
{ // caixa sem sub: a falta de grave não pode esconder o excesso em 250 Hz
 let y=pink;for(const q of [hp(100),hp(100),pk(250,6,1.4),pk(2800,4,2.5)])y=biq(y,...q);const e=D.suggestEQ(run(y,pink,0).curve(12),{f1:60,f2:12000,fn:f=>f<100?6:0,max:4,maxCut:6});ok('EQ com grave faltando acha 250',e.bands.some(b=>Math.abs(Math.log2(b.f/250))<.2&&b.gain<-3),JSON.stringify(e.bands));}
{const a=D.parseCal('"Sens Factor =-1.2dB"\n* x\n20.0\t-1.5\n1000 0.0\n20000 3.0'),b=D.parseCal('20,-1.5\n1000,0\n20000,3'),c=D.parseCal('20,0 -1,5\n1000,0 0,0\n20000,0 3,0');ok('calibração 3 formatos',[a,b,c].every(p=>p.length===3&&p[0][0]===20&&p[0][1]===-1.5&&p[2][1]===3));}
console.log(fail?`${fail} FALHAS`:'TUDO OK');process.exit(fail?1:0);
