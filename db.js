const Database=require('better-sqlite3'),bcrypt=require('bcryptjs');
const db=new Database(process.env.DB_PATH||'diamondbot.db');db.pragma('journal_mode=WAL');
db.exec(`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,username TEXT UNIQUE NOT NULL,pw TEXT NOT NULL,role TEXT DEFAULT 'supporter',perms TEXT DEFAULT '[]',created INTEGER DEFAULT(unixepoch()));
CREATE TABLE IF NOT EXISTS tickets(id INTEGER PRIMARY KEY,token TEXT UNIQUE,subject TEXT,source TEXT,author TEXT,status TEXT DEFAULT 'offen',assignee TEXT,thread_id TEXT,created INTEGER DEFAULT(unixepoch()),updated INTEGER DEFAULT(unixepoch()));
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY,ticket_id INTEGER,author TEXT,staff INTEGER,content TEXT,created INTEGER DEFAULT(unixepoch()));
CREATE TABLE IF NOT EXISTS forms(id INTEGER PRIMARY KEY,name TEXT,questions TEXT,active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS applications(id INTEGER PRIMARY KEY,form TEXT,name TEXT,discord_id TEXT,answers TEXT,status TEXT DEFAULT 'ausstehend',reason TEXT,decided_by TEXT,msg_id TEXT,created INTEGER DEFAULT(unixepoch()));
CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY,user TEXT,action TEXT,created INTEGER DEFAULT(unixepoch()));`);
if(!db.prepare('SELECT 1 FROM users WHERE username=?').get('MilanHD')){
  if(!process.env.ADMIN_PASSWORD)throw new Error('ADMIN_PASSWORD in .env setzen');
  db.prepare("INSERT INTO users(username,pw,role) VALUES('MilanHD',?,'admin')").run(bcrypt.hashSync(process.env.ADMIN_PASSWORD,12));
}
if(!db.prepare('SELECT 1 FROM forms').get()){const f=db.prepare('INSERT INTO forms(name,questions) VALUES(?,?)');
  f.run('Supporter',JSON.stringify(['Wie alt bist du?','Warum möchtest du Supporter werden?','Wie viel Zeit hast du pro Woche?']));
  f.run('Moderator',JSON.stringify(['Wie alt bist du?','Welche Moderations-Erfahrung hast du?','Wie reagierst du auf einen Regelverstoß?']));}
db.log=(u,a)=>db.prepare('INSERT INTO activity(user,action) VALUES(?,?)').run(u,a);
module.exports=db;
