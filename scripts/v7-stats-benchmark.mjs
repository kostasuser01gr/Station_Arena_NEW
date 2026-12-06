import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
const db=new DatabaseSync(':memory:');
const sizes=[0,5,125,500,5000,20000];
const sql="SELECT COUNT(*) attempts,COALESCE(SUM(a.correct),0) correct,COALESCE(SUM(a.points),0) xp FROM attempts a WHERE a.player_id=? AND (a.room_id IS NULL OR EXISTS (SELECT 1 FROM rooms r WHERE r.id=a.room_id AND r.status='finished'))";
db.exec("CREATE TABLE rooms(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE attempts(id TEXT PRIMARY KEY,player_id TEXT,question_id TEXT,room_id TEXT,correct INTEGER,points INTEGER,created INTEGER); CREATE INDEX attempts_player ON attempts(player_id,created); INSERT INTO rooms VALUES ('done','finished'),('open','active');");
const insert=db.prepare("INSERT INTO attempts VALUES(?,?,?,?,?,?,?)");
const profile=()=>db.prepare(sql).get('p');
const measure=()=>{const t=performance.now();for(let i=0;i<50;i++)profile();return performance.now()-t};
for(const size of sizes){
 db.exec('DROP INDEX IF EXISTS stats_candidate; DELETE FROM attempts; BEGIN');
 for(let i=0;i<size;i++)insert.run('a'+i,'p','q'+(i%196),i%5===0?'open':i%3===0?'done':null,i%2,i%2?120:0,i);
 db.exec('COMMIT');
 const expected=profile(),before=measure(),baselinePlan=db.prepare('EXPLAIN QUERY PLAN '+sql).all('p');
 db.exec('CREATE INDEX stats_candidate ON attempts(player_id,room_id,correct,points)');
 assert.deepEqual(profile(),expected);
 const after=measure(),candidatePlan=db.prepare('EXPLAIN QUERY PLAN '+sql).all('p');
 db.exec("UPDATE rooms SET status='finished' WHERE id='open'");
 assert.equal(profile().attempts,size);
 db.exec("UPDATE rooms SET status='active' WHERE id='open'");
 console.log(JSON.stringify({size,baselineMs:before,candidateMs:after,baselinePlan,candidatePlan,qualification:'SQLite wall-clock only; candidate covering index adds write amplification and is not deployed'}));
}
db.close();
