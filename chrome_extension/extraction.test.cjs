// Pure extraction contract checks. No browser network, cookies or user data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(__dirname + '/content.js', 'utf8');
const start = source.indexOf('function extractDetailAttributes()');
const end = source.indexOf('// ── 陪伴模式', start);
assert(start >= 0 && end > start);
function extract(nodes, tokens) {
 const context = {document: {querySelector: selector => nodes[selector] ? {textContent:nodes[selector]} : null, querySelectorAll:()=>tokens.map(textContent=>({textContent}))}};
 vm.createContext(context);vm.runInContext(source.slice(start,end),context);
 return context.extractDetailAttributes();
}
const empty=extract({},[]);
assert.equal(empty.city,'');assert.equal(empty.education,'');assert.equal(empty.experience,'');
const actual=extract({},['3-5年','本科','公司简介有10年以上历史与本科合作项目']);
assert.equal(actual.experience,'3-5年');assert.equal(actual.education,'本科');
assert.equal(actual.city,''); // Never substitute the search city for observed city.
console.log('PASS detail attributes: explicit short facts; absent values stay unknown');
