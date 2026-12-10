const {Client,GatewayIntentBits,EmbedBuilder,ActionRowBuilder,ButtonBuilder,ButtonStyle,ModalBuilder,TextInputBuilder,TextInputStyle,MessageFlags,Events}=require('discord.js');
module.exports=svc=>{const E=process.env,eph={flags:MessageFlags.Ephemeral},quiet={allowedMentions:{parse:[]}};
  const c=new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMessages,GatewayIntentBits.MessageContent]});
  const ready=new Promise(r=>c.once(Events.ClientReady,()=>{console.log('Bot online: '+c.user.tag);r()}));
  if(E.DISCORD_TOKEN)c.login(E.DISCORD_TOKEN).catch(e=>console.error('Bot-Login fehlgeschlagen:',e.message));else console.warn('Kein DISCORD_TOKEN – Discord-Funktionen deaktiviert');
  const ch=async id=>{await ready;return c.channels.fetch(id)},log=e=>console.error('Discord:',e.message);
  const isStaff=m=>!!E.STAFF_ROLE_ID&&m?.roles?.cache?.has(E.STAFF_ROLE_ID);
  const color={ausstehend:0x4F8CFF,angenommen:0x23A55A,abgelehnt:0xF23F43};
  const appEmbed=a=>new EmbedBuilder().setTitle(`📝 Bewerbung #${a.id} – ${a.form}`).setColor(color[a.status]).setTimestamp(a.created*1000)
    .addFields({name:'Bewerber',value:a.name+(a.discord_id?` (<@${a.discord_id}>)`:'')},...a.answers.map(x=>({name:x.q.slice(0,256),value:(x.a||'–').slice(0,1024)})),
      ...(a.status!=='ausstehend'?[{name:'Entscheidung',value:`**${a.status}** von ${a.decided_by}${a.reason?`\nGrund: ${a.reason}`:''}`.slice(0,1024)}]:[]));
  const buttons=id=>new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('app:angenommen:'+id).setLabel('Annehmen').setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId('app:abgelehnt:'+id).setLabel('Ablehnen').setStyle(ButtonStyle.Danger));

  c.on('interactionCreate',async i=>{try{
    if(!i.customId?.match(/^(app|dec):/))return;
    if(!isStaff(i.member))return i.reply({content:'Dafür brauchst du die Team-Rolle.',...eph});
    const [type,st,id]=i.customId.split(':');
    if(type==='app'&&i.isButton())return i.showModal(new ModalBuilder().setCustomId(`dec:${st}:${id}`).setTitle(st==='angenommen'?'Bewerbung annehmen':'Bewerbung ablehnen')
      .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('reason').setLabel('Grund (optional)').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(1000))));
    if(type==='dec'&&i.isModalSubmit()){svc.decide(+id,st,i.fields.getTextInputValue('reason'),i.user.username+' (Discord)');return i.reply({content:`Bewerbung #${id} ${st}.`,...eph})}
  }catch(e){if(i.isRepliable()&&!i.replied)i.reply({content:e.message,...eph}).catch(()=>{})}});

  // Antworten im Ticket-Thread auf Discord -> Webseite
  c.on('messageCreate',m=>{if(m.author.bot||!m.channel.isThread())return;const t=svc.db.prepare('SELECT id,status FROM tickets WHERE thread_id=?').get(m.channel.id);
    if(t&&t.status!=='geschlossen')svc.addMessage(t.id,m.member?.displayName||m.author.username,1,m.content,true)});

  return{
    async postApplication(a){if(!E.APPLICATION_CHANNEL_ID)return;try{const msg=await(await ch(E.APPLICATION_CHANNEL_ID)).send({embeds:[appEmbed(a)],components:[buttons(a.id)],...quiet});svc.db.prepare('UPDATE applications SET msg_id=? WHERE id=?').run(msg.id,a.id)}catch(e){log(e)}},
    async decided(a){
      try{if(a.msg_id){const msg=await(await ch(E.APPLICATION_CHANNEL_ID)).messages.fetch(a.msg_id);await msg.edit({embeds:[appEmbed(a)],components:[]})}}catch(e){log(e)}
      try{if(a.discord_id)await(await c.users.fetch(a.discord_id)).send(`💎 Deine Bewerbung als **${a.form}** wurde **${a.status}**.${a.reason?`\nBegründung: ${a.reason}`:''}`)}catch(e){log(e)}},
    async postTicket(t,first){if(!E.TICKET_CHANNEL_ID)return;try{const msg=await(await ch(E.TICKET_CHANNEL_ID)).send({...quiet,embeds:[new EmbedBuilder().setTitle(`🎫 Ticket #${t.id}: ${t.subject}`).setColor(0x4F8CFF).setDescription(first||'–').addFields({name:'Von',value:t.author,inline:true},{name:'Quelle',value:t.source,inline:true})]});
      const th=await msg.startThread({name:`ticket-${t.id}`});svc.db.prepare('UPDATE tickets SET thread_id=? WHERE id=?').run(th.id,t.id)}catch(e){log(e)}},
    async postMessage(tid,m){const t=svc.db.prepare('SELECT thread_id FROM tickets WHERE id=?').get(tid);if(!t?.thread_id)return;try{await(await ch(t.thread_id)).send({content:`**${m.author}**${m.staff?' (Team, Web)':''}: ${m.content}`.slice(0,2000),...quiet})}catch(e){log(e)}},
    async ticketUpdate(t){if(!t.thread_id)return;try{const th=await ch(t.thread_id);await th.send({content:`ℹ️ Status: **${t.status}**${t.assignee?` – Bearbeiter: ${t.assignee}`:''}`,...quiet});if(t.status==='geschlossen')await th.setArchived(true)}catch(e){log(e)}}
  }};
