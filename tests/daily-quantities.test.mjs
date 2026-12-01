import assert from 'node:assert/strict';
import {quantitySelection,quantitySaveRows,boxLimitSelection,boxLimitKey,boxLimitChanges} from '../dist/assets/admin/daily-quantities.js';
const product={id:'a',name:'Vanilla'}, dates=['2026-10-01','2026-10-02','2026-10-03'];
const rows=[{product_id:'a',date:dates[0],capacity:20,reserved:12,configured:true},{product_id:'a',date:dates[1],capacity:0,reserved:0,configured:true},{product_id:'a',date:dates[2],capacity:0,reserved:0,configured:false,available:false}];
assert.equal(quantitySelection('a',['2026-10-04'],rows).value,'0');
assert.equal(quantitySaveRows([product],rows,dates,{a:'25'},'2026-09-24','fill_unconfigured').length,1);
assert.equal(quantitySaveRows([product],rows,dates,{a:'25'},'2026-09-24','replace').length,3);
assert.deepEqual(quantitySaveRows([product],rows,dates,{a:'25'},'2026-09-24','replace').map(r=>r.expected),[
  {capacity:20,available:true,configured:true}, {capacity:0,available:true,configured:true}, {capacity:0,available:false,configured:false},
]);
assert.equal(quantitySaveRows([product],[],dates,{a:'2'},'2026-09-24')[0].expected,null);
assert.deepEqual(quantitySelection('a',dates,rows,{a:'5'},'fill_unconfigured').reserved,[0]);
assert.deepEqual(quantitySelection('a',dates.slice(0,2),rows,{a:'5'},'fill_unconfigured').reserved,[]);
assert.match(boxLimitSelection([dates[0]],[{date:dates[0],capacity:5,configured:true}],{[boxLimitKey]:'7'},20,'fill_unconfigured').status,/no dates will change/i);
assert.throws(()=>quantitySaveRows([product],rows,dates,{a:'11'},'2026-09-24'),/12 already ordered/);
assert.equal(quantitySaveRows([product],rows,dates,{a:'11'},'2026-09-24','fill_unconfigured').length,1);
assert.equal(quantitySaveRows([product],[],['2026-10-04'],{a:'0'},'2026-09-24')[0].capacity,0);
const saved=[{date:dates[0],capacity:20,reserved:17,configured:true},{date:dates[1],capacity:null,reserved:2,configured:false}];
assert.equal(boxLimitSelection([dates[0]],saved).status,'Date override · 3 left · 17 already booked');
assert.equal(boxLimitSelection(dates,saved).mixed,true);
assert.match(boxLimitSelection([dates[0]],saved,{[boxLimitKey]:'0'}).status,/0 left/);
assert.deepEqual(boxLimitChanges(dates,saved,{a:'20'}),[]);
assert.deepEqual(boxLimitChanges(dates,saved,{[boxLimitKey]:'0'},'fill_unconfigured').map(r=>r.date),dates.slice(1));
assert.deepEqual(boxLimitChanges([dates[0]],saved,{[boxLimitKey]:''}),[{date:dates[0],capacity:null,expected:20,configured:true}]);
assert.throws(()=>boxLimitChanges(dates,saved,{[boxLimitKey]:'2.5'}),/whole box limit/);
const unlimited={date:dates[2],capacity:null,reserved:3,configured:true};
assert.match(boxLimitSelection([dates[1]],saved,{},20).status,/Monthly default · 18 left/);
assert.equal(boxLimitSelection([dates[2]],[unlimited],{},20).value,'');
assert.equal(boxLimitSelection([dates[2]],[unlimited],{[boxLimitKey]:'inherit'},20).value,'20');
assert.equal(boxLimitSelection(dates,[...saved,unlimited],{},20).mixed,true);
assert.deepEqual(boxLimitChanges(dates,[...saved,unlimited],{[boxLimitKey]:'inherit'}),[
  {date:dates[0],capacity:null,expected:20,configured:true,inherit:true},
  {date:dates[2],capacity:null,expected:null,configured:true,inherit:true},
]);
assert.deepEqual(boxLimitChanges(dates,[...saved,unlimited],{[boxLimitKey]:'inherit'},'fill_unconfigured'),[]);
console.log('PASS daily flavor quantities, monthly and individual box limits, mixed selection and inheritance');
