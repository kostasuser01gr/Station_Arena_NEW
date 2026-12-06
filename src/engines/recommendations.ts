import type {Attempt} from '../domain/models';
type Count={category:string;n:number};
type Mastered={id:string;category:string};
export type Recommendation={category:string;due:number;coverage:number;accuracy:number|null;reason:'due'|'gap'|'maintain'};
export function recommendations(attempts:Attempt[],counts:Count[],mastered:Mastered[],now:number):Recommendation[]{
 const byQuestion=new Map<string,Attempt[]>();
 for(const a of [...attempts].filter(a=>Number.isFinite(Date.parse(a.completedAt))&&Date.parse(a.completedAt)<=now).sort((a,b)=>Date.parse(b.completedAt)-Date.parse(a.completedAt)||(a.id<b.id?1:a.id>b.id?-1:0)).slice(0,500)){
  const list=byQuestion.get(a.questionId)??[];if(list.length<3){list.push(a);byQuestion.set(a.questionId,list)}
 }
 const rows=counts.filter(c=>c.n>0).map(c=>{
  const history=Array.from(byQuestion.values()).filter(a=>a[0].categoryId===c.category);
  const due=history.filter(a=>Date.parse(a[0].completedAt)+(a[0].correct?(a[1]?.correct?(a[2]?.correct?7:3):1)*86400000:0)<=now).length;
  const coverage=Math.min(100,Math.round(new Set(mastered.filter(q=>q.category===c.category).map(q=>q.id)).size/c.n*100));
  const recent=history.flat().slice(0,24);
  const accuracy=recent.length?Math.round(recent.filter(a=>a.correct).length/recent.length*100):null;
  const reason:Recommendation['reason']=due?'due':coverage<100?'gap':'maintain';
  return {category:c.category,due,coverage,accuracy,reason};
 });
 return rows.sort((a,b)=>b.due-a.due||a.coverage-b.coverage||(a.accuracy??0)-(b.accuracy??0)||(a.category<b.category?-1:a.category>b.category?1:0));
}
