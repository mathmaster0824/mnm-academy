'use strict';
/* PDF 엔진 어댑터 — 사무실(office-core)이 쓰는 open/classify/analyze/cropPage/sha256 을 PDF.js 로 구현한다. 브라우저·Node 공용 */
(function(root){
  const X=(typeof require!=='undefined'&&typeof module!=='undefined')?require('../textbook-pdfjs-extract.js'):root.MnmTextbookPdfjs;
  // env: {pdfjs, canvasFor(doc)->makeCanvas(w,h), toBlob(canvas)->Promise<Blob|Buffer>, sha256(buf)->Promise<hex>}
  function makeEngine(env){
    X.setOps(env.pdfjs.OPS);
    return {
      sha256:b=>env.sha256(b),
      async open(buf){const src=ArrayBuffer.isView(buf)?new Uint8Array(buf.buffer,buf.byteOffset,buf.byteLength):new Uint8Array(buf);const data=new Uint8Array(src.length);data.set(src);return env.pdfjs.getDocument({data,verbosity:0}).promise},
      async close(doc){try{await doc.destroy()}catch(_){}},
      async classify(doc){return X.sampleClassify(doc,12)},
      async analyze(doc,o){return X.extractPdf(doc,{makeCanvas:env.canvasFor(doc),OPS:env.pdfjs.OPS,onProgress:o&&o.onPage})},
      async cropPage(doc,pg,items){doc.__pool=doc.__pool||{};return X.cropPage(doc,pg,items,{makeCanvas:env.canvasFor(doc),toBlob:env.toBlob,pool:doc.__pool})}
    };
  }
  const api={makeEngine};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MnmOfficeEngine=api;
})(typeof self!=='undefined'?self:this);
