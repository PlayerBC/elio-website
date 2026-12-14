import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export default async function({db,check,state}){
  const h=state.h;
  const settings=()=>h.scalar('select data from elio.settings where id');
  const original=await settings();
  const option={label:'Fixture Bank',account_name:'Test Shop',account_number:'0000001234',note:''};
  // Use a valid, current edit so an invalid payload or a stale revision cannot mask a permission failure.
  const edit={expected_revision:original.edit_revision??0,settings:{
    payment_options:[option],payment_note:'Example payment note',
    payment_options_revision:original.payment_options_revision??0
  }};
  const direct=()=>h.scalar('select to_jsonb(d) from elio.direct_payment_settings d where id');
  const currentMethods=await direct();
  const labels={revision:currentMethods.revision,methods:[{label:'Fixture terminal',active:true}]};
  const rights=['orders','payments','pos','stock'];
  const actor=randomUUID(),email='destination-'+actor+'@example.test';
  await db.query('insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())',[actor,email]);
  const role=()=>h.scalar('select role from elio.staff where user_id=$1',[actor]);
  const denied=promise=>assert.rejects(promise,{code:'42501'});
  const edits=[['save_settings',edit],['pos_save_direct_methods',labels],['save_staff',{email,role:'owner'}]];
  try{
    await check('Guests, customers and all 15 staff permission combinations cannot change shop payment details, Direct Sales methods or team access',async()=>{
      for(const user of [null,h.ids.customer]){
        for(const [action,payload] of edits)await denied(h.rawApi(action,payload,user));
      }
      for(let mask=1;mask<16;mask++){
        const permissions=rights.filter((_,i)=>mask&(1<<i));
        await h.rawApi('save_staff',{email,role:'staff',permissions},h.ids.owner);
        for(const [action,payload] of edits)await denied(h.rawApi(action,payload,actor));
        assert.equal(await role(),'staff');
      }
      assert.deepEqual(await settings(),original);
      assert.deepEqual(await direct(),currentMethods);
    })();
    await check('Shop and Direct Sales payment edits and team membership require a matching MFA session',async()=>{
      const request=(action,payload,claims)=>h.as(h.ids.owner,()=>db.query(
        'select public.shop_api($1,$2::jsonb,null)',[action,JSON.stringify(payload)]
      ),'authenticated',claims);
      for(const claims of [{aal:'aal1'},{aal:'aal2',session_id:randomUUID()}]){
        for(const [action,payload] of edits)await assert.rejects(request(action,payload,claims),{code:'P0MFA'});
      }
      assert.equal(await role(),'staff');
      assert.deepEqual(await settings(),original);
      assert.deepEqual(await direct(),currentMethods);
    })();
    await check('A verified owner can edit payment details and Direct Sales methods independently of the homepage',async()=>{
      await db.exec('begin');
      try{
        const updated=await h.rawApi('pos_save_direct_methods',labels,h.ids.owner);
        assert.deepEqual(updated.methods,labels.methods);
        assert.equal(updated.revision,currentMethods.revision+1);
        assert.deepEqual(await settings(),original);
        const saved=await h.rawApi('save_settings',edit,h.ids.owner);
        assert.deepEqual(saved.payment_options,[option]);
        assert.equal(saved.payment_options_revision,edit.settings.payment_options_revision+1);
        assert.match(saved.payment_instructions,/0000001234/);
        await h.rawApi('save_settings',{expected_revision:saved.edit_revision,settings:{homepage_intro:'Freshly baked for you.'}},h.ids.owner);
        const current=await settings();
        assert.deepEqual((await direct()).methods,updated.methods);
        for(const key of ['payment_options','payment_note','payment_instructions','payment_options_revision']){
          assert.deepEqual(current[key],saved[key]);
        }
      }finally{await db.exec('rollback');}
    })();
  }finally{
    await db.query('delete from elio.staff where user_id=$1',[actor]);
    await db.query('delete from auth.users where id=$1',[actor]);
  }
}
