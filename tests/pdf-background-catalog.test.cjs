const test=require('node:test');
const assert=require('node:assert/strict');
const core=require('../textbook-registration-core.js');
test('explicit edition only and optional publisher',()=>{
 assert.deepEqual(core.pdfFilenameEdition('중1-1 22개정 학생용.pdf'),{edition:'2022 개정',curriculum:'2022 개정'});
 assert.equal(core.pdfFilenameEdition('중1-1 2026 학생용.pdf').edition,'');
 assert.deepEqual(core.pdfFilenameEdition('15개정 22개정.pdf'),{});
 assert.equal(core.pdfKnownPublisher('디딤돌 개념북'),'디딤돌');
 assert.equal(core.pdfKnownPublisher('디딤돌 쎈'),'');
});
test('catalog distinguishes editions and never guesses missing edition',()=>{
 const courses=[{id:'c',name:'중1-1'}];
 const catalogs=new Map([['c',new Map([['디딤돌 개념북',{title:'디딤돌 개념북',editions:[{id:'old',edition:'2022 개정'}]}]])]]);
 assert.equal(core.suggestTextbookPdf('중1-1 디딤돌 개념북 22개정 학생용.pdf',courses,catalogs).bookId,'old');
 assert.equal(core.suggestTextbookPdf('중1-1 디딤돌 개념북 학생용.pdf',courses,catalogs).bookId,'');
});
