import { ANIONS, CATIONS, FORMULA_HTML, LABELS, reactionKind } from '../shared/cards.js';
import { lesson, teachers, topics, type LessonFrame } from '../shared/tutorial.js';
import { money } from '../shared/economy.js';
import type { ActionIntent, GameState } from '../shared/types.js';
import type { PublicUser } from './types.js';
import { message, panel } from './lobby.js';
import { httpPost } from './online.js';
import { escapeHtml as esc } from './dom.js';

const formula = (id: string) => FORMULA_HTML[id] ?? esc(LABELS[id] ?? id);
const portraits = teachers.flat();
export function chemistAvatar(name:string){
  return `<img class="account-avatar chemist-avatar" src="/chemist-${portraits.indexOf(name)}.webp" alt="" width="44" height="44">`;
}
function table() {
  const marks = { solid: '沉', gas: '气', micro: '微', weak: '弱', nonexistent: '×', special: '特', free: '溶' };
  return `<p>按游戏规则判定。沉：沉淀　微：微溶　气：气体　弱：弱电解质　×：不能在水中存在　溶：无特殊反应。</p>
  <div class="sol-table"><table><thead><tr><th>阳/阴</th>${ANIONS.map((a) => `<th><span>${formula(a)}</span></th>`).join('')}</tr></thead><tbody>
  ${CATIONS.map(
    (c) =>
      `<tr><th>${formula(c)}</th>${ANIONS.map((a) => {
        const k = reactionKind(c, a) ?? 'free';
        return `<td data-kind="${k}">${marks[k]}</td>`;
      }).join('')}</tr>`,
  ).join('')}</tbody></table></div>`;
}
const rules = [
  `<h3>每人单独计分</h3><p>基础分 B = [5 × (R + F) × √(炸数 + 1) + √回合数 × (人数 − 1)²] × 全场剩牌 ÷ (自己剩牌 + 1)。人数和剩牌只统计真人。</p>
  <p>反应分 R：每组反应累加 (参与离子数² + 1) ÷ 2。功能分 F：累加引擎登记的每次影响数的平方，跟牌沿用前次影响数。加钠和王炸计入炸数。</p>
  <p>积分 = B × [1 + 0.25 × 各对手 tanh((对手水平分 − 自己水平分) ÷ 800) 的平均值] × 胜负系数。胜者乘 1.5，其余乘 0.8，保留两位小数。</p><p>例如同水平双人局，4 回合、一次两离子反应、无功能牌和炸，胜者还剩 0 张，对手剩 3 张：B = (5 × 2.5 + 2) × 3 = 43.5，获得 65.25 积分及 65.25 mol Pt。消费不扣积分。</p>`,
  `<h3>初始水平分 1000</h3><p>逐一比较真人对手。预期胜率 E = 1 ÷ [1 + 10<sup>(对手水平分 − 自己水平分) / 1000</sup>]，限制在 15% 至 85% 之间。</p><p>实际结果 S：赢得整局记 1，对手赢得整局记 0。双方均未夺冠则比较未修正基础分，高者 1、相等 0.5、低者 0。</p><p>水平分变化 = 24 × 所有对手的 (S − E) 的平均值，没有零分下限。两位同水平玩家对战，胜者 +12，败者 −12。教程不改变水平分。</p>`,
  `<h3>为什么有时不能反应？</h3><p>先检查电荷是否配平。Cu²⁺ 需要两张 OH⁻，可以合用溶液中已有的 OH⁻。若反应成立，每次奖励参与牌数的一半向上取整的操作步数。未参与的牌留在溶液里。</p><h3>清场与加牌</h3><p>足量用真实离子换行动步数；强酸、强碱用虚拟试剂让下家加牌。遇到功能牌加牌时，可接受、跟同名牌，或用加钠、王炸抵挡。先出完手牌获胜。</p><h3>为什么输了也有积分？</h3><p>积分衡量本局表现，水平分比较实际结果和预期胜率。即使打出多次反应获得积分，落败仍可能降低水平分。</p>`,
];
export function openGuide(user:PublicUser|undefined,start:(stage:number)=>void){
  const d = panel('新手指南', '<nav></nav><section class="lessons"></section>');
  const content = d.querySelector('section')!,
    nav=d.querySelector('nav')!;
  function menu(tab=0){
    d.classList.toggle('sol-guide',tab===1);
    nav.innerHTML = ['教程局', '物质溶解性表', '积分规则', '水平分规则', '规则解读']
      .map((s, i) => `<button class="btn ${i === tab ? 'primary' : ''}" data-tab="${i}">${s}</button>`)
      .join('');
    const progress = user?.tutorial;
    content.innerHTML =
      tab === 1
        ? table()
        : tab
          ? rules[tab - 2]
          : `<p>${user ? '通关 ' + (progress?.completed.length ?? 0) + ' / 5' : '游客可练习，登录后通关才能领奖'} · 全部通关额外奖励 20 积分和 20.00 mol Pt</p>
      ${topics.map((s, i) => `<div class="entry hrow"><b>0${i + 1}　${s}</b><strong>${teachers[i].join('、')}</strong><small>${i === 4 ? '最高 ' + (progress?.best ?? 0) + ' 分 · 仅补差额' : '首通 20 积分 + 20.00 mol Pt'}</small><button class="btn" data-stage="${i + 1}">${progress?.completed.includes(i + 1) ? '再挑战' : '开始'}</button></div>`).join('')}`;
  }
  d.addEventListener('click',event=>{
    const b=(event.target as Element).closest('button');
    if(b?.dataset.tab)return menu(Number(b.dataset.tab));
    if(b?.dataset.stage){d.close();start(Number(b.dataset.stage));}
  });
  menu();
}

export class Tutorial {
  moves:number[]=[];
  state:ReturnType<typeof lesson>;
  feedback?:GameState;
  private feedbackTeacher='';
  reward='';
  retry=false;
  constructor(readonly stage:number, readonly account?:string, username?:string){
    this.state=lesson(stage,[],{username});
  }
  get hint(){return this.state.actions[this.state.hint];}
  private animating=false;
  get locked(){return this.animating||!!this.feedback||this.state.done;}
  async continuePuzzle(animate:(before:GameState,action:ActionIntent)=>Promise<void>){
    if(!this.feedback)return;
    this.feedback=undefined;
    const opening=this.state.opening;
    if(!opening)return;
    this.animating=true;
    try{await animate(opening.before,opening.action);}
    finally{this.animating=false;}
  }
  async advance(index:number, animate:(frame:LessonFrame)=>Promise<boolean>){
    if(this.locked)return;
    const frames:LessonFrame[]=[];
    const next=lesson(this.stage,[index],{cursor:this.state,frames});
    this.animating=true;
    try{
      for(const frame of frames)if(!await animate(frame))return;
    }finally{this.animating=false;}
    if(!next.done&&next.index>this.state.index){
      this.feedback=next.last;
      this.feedbackTeacher=this.state.teacher;
      this.reply=this.state.reply;
    }
    this.moves.push(index);
    this.state=next;
  }
  private reply='';
  async settle(){
    this.retry=false;
    this.reward='正在结算…';
    try{
      const result=await httpPost('/api/tutorial',{stage:this.stage,moves:this.moves});
      this.reward=`本次获得 ${result.reward} 积分和 ${money(result.reward)}${result.bonus?'（含全通奖励）':''}`;
      return result.user as PublicUser;
    }catch(e){this.retry=true;this.reward=message(e);}
  }
  render(describe:(a:ActionIntent)=>string){
    const {done,won,score,line,index,total,teacher,actions,hint}=this.state;
    const speaker=this.feedback?this.feedbackTeacher:teacher;
    const button=(action:string,title:string,n=0,primary=false)=>`<button class="btn ${primary?'primary':''}" data-act="tutorial-${action}" data-index="${n}">${title}</button>`;
    const controls=this.animating?'':this.feedback?button('continue','继续',0,true):done?
      (this.retry?button('retry','重试结算'):button('start','再挑战',this.stage))+(this.stage<5?button('start','下一关',this.stage+1,true):''):
      actions.map((a,i)=>a.type==='pass'&&this.stage===5||a.type==='accept-draw'||a.type==='resolve-impurity'||a.type==='counter-draw'||a.type==='follow-function'?button('move',describe(a),i,i===hint):'').join('');
    const progress=total?` · ${Math.min(index+(this.feedback?0:1),total)}/${total}`:'';
    return `<aside class="tutorial-strip" aria-live="polite">${chemistAvatar(speaker)}<div class="lesson-dialogue"><b>第 ${this.stage} 关${progress}　${esc(speaker)}</b>　${esc(this.feedback?this.reply:line)}
      ${done&&won?`<strong>　${score} 分　${esc(this.reward)}</strong>`:''}</div>
      <div class="tutorial-controls">${controls}${button('menu','返回指南')}</div></aside>`;
  }
}
