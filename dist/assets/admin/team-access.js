export const staffTools = [
  {key:'orders', label:'Orders & fulfillment', detail:'Orders, tracking, calendar, kitchen checklists and sales reports.', view:'orders'},
  {key:'payments', label:'Payment review', detail:'View submitted receipts and approve or reject payments.', view:'orders'},
  {key:'pos', label:'Point of sale', detail:'Record and edit direct orders and pop-up sales.', view:'pos'},
  {key:'stock', label:'Daily stock', detail:'Set daily flavor quantities and box limits.', view:'inventory'}
];
const keys=staffTools.map(tool=>tool.key);
export function staffHas(state,key){
  return state.role==='owner' || (state.role==='staff' && (state.staff_permissions??keys).includes(key));
}
export function limitedStaff(state){
  return state.role==='staff' && Array.isArray(state.staff_permissions) && !keys.every(key=>state.staff_permissions.includes(key));
}
export function canVisit(state,view){
  if(state.role!=='staff'||!Array.isArray(state.staff_permissions))return true;
  if(view==='overview')return true;
  if(view==='orders')return staffHas(state,'orders')||staffHas(state,'payments');
  if(['calendar','production','checklist','analytics'].includes(view))return staffHas(state,'orders');
  if(view==='pos')return staffHas(state,'pos');
  return view==='inventory' && staffHas(state,'stock');
}

export function teamPanel(people,{esc,badge,input,select,option,formError,disabled}){
  const rows=people.map(person=>{
    const tools=person.role==='owner'?'Full access':staffTools.filter(tool=>(person.permissions??keys).includes(tool.key)).map(tool=>tool.label).join(' · ');
    return `<tr><td>${esc(person.email)}</td><td>${badge(person.role)}<small class="team-rights-summary">${esc(tools)}</small></td><td><button type="button" class="button button-quiet" data-action="edit-team-access" data-id="${esc(person.user_id)}" ${disabled}>Edit access</button></td></tr>`;
  }).join('');
  return `<section class="panel"><div class="section-heading"><h2>Team members</h2><button type="button" class="button button-secondary" data-action="load-team" ${disabled}>Refresh team</button></div>
    ${rows?`<div class="table-wrap"><table class="data-table team-list"><thead><tr><th>Email</th><th>Access</th><th>Actions</th></tr></thead><tbody>${rows}</tbody></table></div>`:''}
    <div class="subsection"><h3>Add or change access</h3><p class="muted">Use an account with a verified email address.</p>
    <form data-form="staff">${formError}<div class="field-row">${input('email','Verified account email','','email','required')}${select('role','Access level',option('staff','Staff','staff')+option('owner','Owner','staff')+option('none','Remove team access','staff'))}</div>
    <fieldset class="team-permissions"><legend>Staff permissions</legend><div class="team-permission-grid">${staffTools.map(tool=>`<label><input type="checkbox" name="permission" value="${tool.key}"><span><strong>${tool.label}</strong><small>${tool.detail}</small></span></label>`).join('')}</div></fieldset>
    <button type="submit" class="button" ${disabled}>Update access</button></form></div></section>`;
}
export function setTeamEditor(form,person){
  if(person)form.elements.email.value=person.email;
  form.elements.role.value=person?.role??'staff';
  for(const field of form.querySelectorAll('[name=permission]'))field.checked=person?.role==='staff' && (person.permissions??keys).includes(field.value);
  form.querySelector('fieldset').hidden=form.elements.role.value!=='staff';
}
export function teamPayload(form,people){
  const email=form.elements.email.value.trim().toLowerCase(),role=form.elements.role.value;
  const person=people.find(member=>member.email.toLowerCase()===email);
  const expected=person?{role:person.role,permissions:person.role==='staff'?(person.permissions??keys):null}:null;
  if(role!=='staff')return {email,role,expected};
  const permissions=new FormData(form).getAll('permission');
  if(!permissions.length){form.querySelector('[name=permission]').focus();throw Error('Choose at least one staff permission.');}
  return {email,role,permissions,expected};
}
