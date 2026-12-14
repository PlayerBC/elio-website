import assert from 'node:assert/strict';

export default async function({db,check,state}){
 const {ids,rawApi,api}=state.h;
 await check('Only an owner can publish a valid homepage introduction, and a fresh guest sees it',async()=>{
  const initial=await api('website_photos');
  assert.deepEqual(Object.keys(initial).sort(),['homepage_intro','photos']);
  assert.equal(initial.homepage_intro,null);
  const settings=(await db.query('select data from elio.settings where id')).rows[0].data;
  const rev=settings.edit_revision??0;
  const save=(text,id,expected_revision=rev)=>rawApi('save_settings',{settings:{homepage_intro:text},expected_revision},id);
  for(const user of [null,ids.customer,ids.staff])await assert.rejects(save('Not permitted',user));
  for(const text of [null,true,123,{},[], '', '  \n\t', 'x'.repeat(241)])await assert.rejects(save(text,ids.owner),/homepage_intro_text/);
  const copy='Baked in small batches.\nChoose your three favorites.';
  const result=await save(copy,ids.owner);
  assert.equal(result.homepage_intro,copy);
  assert.equal(result.edit_revision,rev+1);
  assert.equal(result.shop_name,settings.shop_name);
  assert.equal(result.paused,settings.paused);
  assert.deepEqual(await api('website_photos'),{...initial,homepage_intro:copy});
  assert.equal((await api('website_photos',{},ids.customer)).homepage_intro,copy);
  await assert.rejects(save('Out of date',ids.owner),/changed in another/);
  assert.equal((await api('website_photos')).homepage_intro,copy);
  const max='a'.repeat(240);
  await save(max,ids.owner,result.edit_revision);
  assert.equal((await api('website_photos')).homepage_intro,max);
 })();
}
