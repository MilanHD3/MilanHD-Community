let selectedId=null, selectedStatus=null;
const statusLabel={pending:"Ausstehend",accepted:"Angenommen",rejected:"Abgelehnt",open:"Offen",in_progress:"In Bearbeitung",closed:"Geschlossen"};
async function api(url,opts={}){const r=await fetch(url,{...opts,headers:{"Content-Type":"application/json",...(opts.headers||{})}});if(r.status===401){location.href="/";throw new Error("Nicht angemeldet");}if(!r.ok)throw new Error((await r.text())||"Fehler");return r.json();}
function badge(s){return `<span class="pill ${s}">${statusLabel[s]||s}</span>`}
async function loadData(){
 try{
  const [overview,apps,tickets]=await Promise.all([api("/api/overview"),api("/api/applications"),api("/api/tickets")]);
  const ac=Object.fromEntries(overview.applications.map(x=>[x.status,x.n]));
  const tc=Object.fromEntries(overview.tickets.map(x=>[x.status,x.n]));
  document.querySelector("#pending").textContent=ac.pending||0;
  document.querySelector("#accepted").textContent=ac.accepted||0;
  document.querySelector("#openTickets").textContent=(tc.open||0)+(tc.in_progress||0);
  document.querySelector("#closedTickets").textContent=tc.closed||0;
  document.querySelector("#apps").innerHTML=apps.map(a=>`<tr><td>#${a.id}</td><td><b>${esc(a.applicant_name)}</b></td><td>${esc(a.created_at)}</td><td>${badge(a.status)}</td><td>${a.status==="pending"?`<button class="action accept" onclick="openDecision(${a.id},'accepted')">Annehmen</button><button class="action reject" onclick="openDecision(${a.id},'rejected')">Ablehnen</button>`:"—"}</td></tr>`).join("")||`<tr><td colspan="5" class="muted">Noch keine Bewerbungen vorhanden.</td></tr>`;
  document.querySelector("#ticketsBody").innerHTML=tickets.map(t=>`<tr><td>#${t.id}</td><td>${esc(t.subject)}</td><td>${esc(t.requester)}</td><td>${badge(t.status)}</td><td>${esc(t.created_at)}</td></tr>`).join("")||`<tr><td colspan="5" class="muted">Noch keine Tickets vorhanden.</td></tr>`;
  document.querySelector("#activityList").innerHTML=overview.activity.map(x=>`<div class="activity-item"><b>${esc(x.action)}</b> · ${esc(x.detail)}<small>${esc(x.actor)} · ${esc(x.created_at)}</small></div>`).join("")||`<p class="muted">Noch keine Aktivitäten.</p>`;
 }catch(e){console.error(e)}
}
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function openDecision(id,status){selectedId=id;selectedStatus=status;document.querySelector("#modalTitle").textContent=`Bewerbung #${id} ${status==="accepted"?"annehmen":"ablehnen"}?`;document.querySelector("#reason").value="";document.querySelector("#confirmDecision").textContent=status==="accepted"?"Annehmen":"Ablehnen";document.querySelector("#modal").classList.remove("hidden");}
function closeModal(){document.querySelector("#modal").classList.add("hidden");}
document.querySelector("#confirmDecision").addEventListener("click",async()=>{try{await api(`/api/applications/${selectedId}/decision`,{method:"POST",body:JSON.stringify({status:selectedStatus,reason:document.querySelector("#reason").value})});closeModal();await loadData();}catch(e){alert(e.message)}});
loadData();setInterval(loadData,5000);
