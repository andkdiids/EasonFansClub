
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
const root=process.cwd()
import {test} from 'node:test'
const evidence=path.resolve(process.env.GAME_CENTER_BROWSER_EVIDENCE || 'artifacts/.cache/entertainment-game-motion')
import * as pw from 'playwright'
import {createRequire} from 'node:module'
const resolveModule=createRequire(import.meta.url).resolve
const loadBundler=createRequire(resolveModule('tsx/package.json'))
const esbuild=loadBundler('esbuild')
const css=fs.readFileSync(path.join(root,'components/games/GameFeedbackMotion.module.css'),'utf8')
const manifest=new Map()
const rootAlias=['tsx','ts','js','jsx']
const exists=file=>manifest.has(path.resolve(file))||fs.existsSync(file)
function resolveLocal(start){
 const c=[start,...rootAlias.map(ext=>start+'.'+ext),...rootAlias.map(ext=>path.join(start,'index.'+ext))]
 return c.find(file=>exists(file)&&(!fs.existsSync(file)||fs.statSync(file).isFile()))
}
const safeCss='.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}body{font-family:system-ui;margin:1rem;--foreground:#172335;--surface-elevated:#edf2f5}button,a{display:inline-flex;align-items:center;min-height:38px;padding-inline:8px}header,section,nav{margin:.5rem 0}'
const entry=[
 "import React from 'react'; import {createRoot} from 'react-dom/client';",
 "import { GuessSongGame } from '@/app/entertainment/guess-song/GuessSongGame'; import {GuessSongDuel} from '@/components/games/GuessSongDuel';",
 "import { WantListenGame } from '@/app/games/want-listen/WantListenGame'; import {UndercoverStarClient} from '@/app/games/undercover-star/UndercoverStarClient';",
 "const p=location.pathname; const viewer=new URLSearchParams(location.search).get('viewer')||'winner';",
 "createRoot(document.querySelector('#root')).render(p.includes('want-listen')?<WantListenGame initialSessionId='want-qa'/>:p.includes('duel')?<GuessSongDuel userId={viewer} initialInviteToken={null}/>:p.includes('undercover')?<UndercoverStarClient/>:<GuessSongGame initialSessionId='guess-qa'/>);"
].join('\n')
const modeLabels={WANT_LISTEN:'想听',CANTONESE_FRAGMENT:'粤语残片',FALSE_TITLE:'防不胜防'};
const now=()=>new Date().toISOString();
const later=()=>new Date(Date.now()+3600000).toISOString();
function guess(answered=false) {
 return { id:'guess-qa',mode:'EASY',modeLabel:'简单',status:answered?'COMPLETED':'IN_PROGRESS',riskScore:0,isValid:true,clientSessionToken:'fixture',
   score:answered?270:170,correctCount:answered?2:1,wrongCount:0,currentStreak:answered?2:1,maxStreak:answered?2:1,livesRemaining:3,maxWrongCount:3,totalPlayCount:1,
   currentPosition:2,totalQuestions:null,expiresAt:later(),pausedAt:null,completedAt:answered?now():null,
   question:{answerMode:'CHOICE',publicId:'guess-question',questionAttemptToken:'token-fixture',position:2,playbackDurationSeconds:5,maxPlayCount:5,playCount:1,remainingPlayCount:4,
     options:[{key:'A',label:'样例歌曲 A'},{key:'B',label:'样例歌曲 B'}],answerDeadlineAt:null,answerAvailableAt:null} };
}
function want(mode,answered=false,wrong=false){
 const result=answered?{selectedOptionKey:wrong?'B':'A',correctOptionKey:'A',correct:!wrong,awardedScore:wrong?0:100,correctAnswer:'样例曲名 A',songTitle:'样例曲名 A',completeContext:mode==='CANTONESE_FRAGMENT'?'本处仅为合成测试用字':null}:null
 return {id:'want-qa',mode,modeLabel:modeLabels[mode],status:'IN_PROGRESS',currentQuestion:4,totalQuestions:null,totalAnswered:answered?4:3,
  currentStreak:wrong?0:answered?4:3,maxStreak:answered&&!wrong?4:3,wrongCount:wrong?1:0,livesRemaining:wrong?2:3,maxWrongCount:3,score:answered&&!wrong?400:300,correctCount:answered&&!wrong?4:3,
  startedAt:now(),completedAt:null,completionTimeMs:17000,expiresAt:later(),
  question:{id:'want-question',position:4,hintLevel:1,hints:[{type:'release-year',text:'合成线索'}],context:mode==='CANTONESE_FRAGMENT'?'合成测试歌词空格':null,options:[{key:'A',label:'样例曲名 A'},{key:'B',label:'样例曲名 B'}],result}}
}
const names={winner:'样例获胜者',loser:'样例参与者'}
const duelPerson=(key,idx)=>({id:key,userId:key,uid:100+idx,slot:idx+1,name:names[key],avatarUrl:null,ready:true,isReady:true,isOnline:true,correctCount:idx?0:3,baseCorrectCount:idx?0:3,totalEffectiveAnswerMs:2000})
function duelReward(reason='GRANTED'){
 const a=duelPerson('winner',0),b=duelPerson('loser',1)
 return {matchId:'duel-match',mode:'BUZZER',baseTotalQuestions:30,status:'FINISHED',finishReason:'FORFEIT',winnerId:'winner',
 isDraw:false,rewardAmount:27,reward:{granted:reason==='GRANTED',amount:27,reason,rewardedAt:now()},startedAt:now(),finishedAt:now(),players:[a,b]}
}
function under(phase='VOTING', voted=false){
 const finished=phase==='FINISHED', stateVersion=finished?3:voted?2:1
 const players=['viewer','someone','third'].map((key,index)=>({playerId:key,userId:key,uid:200+index,name:index?('样例玩家 '+index):'样例本人',avatarUrl:null,level:1,isHost:!index,isAlive:true,roleConfirmed:true,isOnline:true,eliminatedAt:null}));
 return {matchId:'under-match',roomId:'under-room',status:finished?'FINISHED':'PLAYING',phase,round:1,revision:stateVersion,stateVersion,updatedAt:now(),serverNow:now(),
  phaseDeadline:finished?null:later(),currentSpeakerId:null,viewerUndercoverFound:false,players,descriptions:[],descriptionHistory:[],
  voteProgress:{submitted:voted?1:0,total:3,stage:'MAIN',abstained:0},voteState:{stage:'MAIN',completedVoteCount:voted?1:0,totalVoterCount:3,abstainCount:0,isComplete:finished},
  viewerVoteStatus:{hasVoted:voted,targetPlayerId:voted?'someone':null,abstained:false,stage:'MAIN'},alivePlayerIds:players.map(p=>p.playerId),voteResult:null,winner:finished?'CIVILIAN':null,tieCandidates:[],roundHistory:[],lastRoundResult:null,
  finalResult:finished?{winner:'CIVILIAN',reason:'UNDERCOVER_GUESS_TIMEOUT',civilianWord:'合成平民词',undercoverWord:'合成卧底词',undercoverPlayerId:'someone',
    players:players.map((p,idx)=>({playerId:p.playerId,userId:p.userId,role:idx===1?'UNDERCOVER':'CIVILIAN',word:'合成词',isAlive:idx!==1,totalVotesReceived:idx===1?1:0}))}:null }
}
function privateUnder(s){
 return {matchId:s.matchId,playerId:'viewer',word:'仅自己可见的合成词',roleConfirmed:true,isAlive:true,phase:s.phase,round:s.round,revision:s.revision,descriptionSubmitted:false,
   voteSubmitted:s.viewerVoteStatus.hasVoted,voteStage:'MAIN',voteTargetId:s.viewerVoteStatus.targetPlayerId,voteAbstained:false,guessSubmitted:false,canDescribe:false,canVote:s.phase==='VOTING'&&!s.viewerVoteStatus.hasVoted,canGuess:false,phaseDeadline:s.phaseDeadline}
}

async function main() {
 fs.mkdirSync(evidence,{recursive:true})
 const b=await esbuild.build({stdin:{contents:entry,loader:'tsx',resolveDir:root},bundle:true,write:false,jsx:'automatic',format:'iife',platform:'browser',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'controlled-real-game',setup(b){
  b.onResolve({filter:/^next(?:\/.*)?$/},args=>({path:args.path,namespace:'next-stub'}))
  b.onLoad({filter:/.*/,namespace:'next-stub'},args=>{
   let src
   if(args.path==='next/navigation') src='const replace=(u)=>history.replaceState(null,"",u); const push=(u)=>location.assign(u); const router={push,replace,back:()=>history.back(),refresh:()=>{}};export const useRouter=()=>router;export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);';
   else if(args.path==='next/link')src='import React from "react";export default function Link({onNavigate,prefetch,...props}){return <a {...props} onClick={onNavigate} />};';
   else if(args.path==='next/image')src='import React from "react";export default function Image({priority,fill,...props}){return <img {...props} />};';
   else src='export default {};';
   return {contents:src,loader:'tsx',resolveDir:root};
  });
  b.onResolve({filter:/\.module\.css$/},()=>({path:'css',namespace:'css'}));
  b.onLoad({filter:/^css$/,namespace:'css'},()=>({contents:'export default new Proxy({}, {get:(_target,key)=>key})'}));
  b.onResolve({filter:/^(?:react(?:-dom)?|scheduler)(?:\/.*)?$/},args=>({path:resolveModule(args.path,{paths:[args.resolveDir||root,root]})}));
  b.onResolve({filter:/^(?:@\/|\.+\/)/},args=>{
   const file=args.path.startsWith('@/')?path.resolve(root,args.path.slice(2)):path.resolve(args.resolveDir,args.path);
   const found=resolveLocal(file);
   return found?{path:found}:undefined;
  });
  b.onLoad({filter:/\.[cm]?tsx?$/},args=>{
   const contents=manifest.get(path.resolve(args.path));
   return contents===undefined?undefined:{contents,loader:args.path.endsWith('.tsx')?'tsx':'ts',resolveDir:path.dirname(args.path)};
  });
 }}]});
 for(const [engine,width] of [[pw.chromium,1280],[pw.webkit,390]]){
  const browser=await engine.launch()
  try{
   for(const test of ['guess','want','fragment','false','duel-winner','duel-loser','duel-failed','undercover']){
    const ctx=await browser.newContext({viewport:{width,height:820},reducedMotion:test==='duel-loser'?'reduce':'no-preference',recordVideo:{dir:path.join(evidence,'recordings'),size:{width,height:820}}})
    await ctx.addInitScript(() => {
     class FixtureSocket {
       static CONNECTING=0; static OPEN=1; static CLOSED=3;
       constructor(){this.readyState=0;setTimeout(()=>{if(this.readyState===0){this.readyState=1;this.onopen?.(new Event('open'))}},10); }
       send(){} close(){this.readyState=3}
       addEventListener(type,cb){this['on'+type]=cb}
       removeEventListener(type){delete this['on'+type]}
     }
     window.WebSocket=FixtureSocket
    })
    const page=await ctx.newPage()
    page.setDefaultTimeout(4500)
    let answers=0, votes=0, snapshot=under()
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    const wantMode=test==='fragment'?'CANTONESE_FRAGMENT':test==='false'?'FALSE_TITLE':'WANT_LISTEN';
    await ctx.route('http://games-feedback.test/**',async r=>{
     const u=new URL(r.request().url()),p=u.pathname
     const common=(data)=>r.fulfill({json:{ok:true,data,...(test.startsWith('duel')?data:{})}})
     if(!p.startsWith('/api/'))return r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>'+safeCss+css+'</style><body><div id="root"></div><script>'+b.outputFiles[0].text.replaceAll('</script','<\\/script')+'</script></body></html>'})
     if(p.includes('/guess-song/sessions/guess-qa/answer')){
      answers++;
      await new Promise(resolve=>setTimeout(resolve,120));
      return common({answerStatus:'CORRECT',correct:true,duplicate:false,skipped:false,correctSongTitle:'样例歌曲 A',awardedScore:100,session:guess(true),ranks:{weekRank:3,monthRank:9}});
     }
     if(p.includes('/guess-song/sessions/guess-qa'))return common(guess())
     if(p.endsWith('/want-listen/sessions/want-qa/answer')){
      answers++; await new Promise(resolve=>setTimeout(resolve,140));
      if (test==='false'&&answers===1) return r.fulfill({status:400,json:{ok:false,error:'合成网络拒绝'}});
      return common({state:want(wantMode,true,r.request().postDataJSON().optionKey==='B')})
     }
     if(p.endsWith('/want-listen/sessions/want-qa/finish'))return common({...want(wantMode,true),status:'COMPLETED'})
     if(p.endsWith('/want-listen/sessions/want-qa')) return common(want(wantMode))
     if(p.endsWith('/duel/rooms'))return common({rooms:[],activeRoom:null,activeMatch:null,isInActiveDuel:false})
     if(p.endsWith('/duel/stats'))return common({stats:{wins:0,participations:0,winRate:0},history:[]})
     if(p.endsWith('/duel/rooms/duel-room'))return common({room:{id:'duel-room',roomCode:'123456',title:'样例房间',mode:'BUZZER',status:'PLAYING',matchId:'duel-match',host:duelPerson('winner',0),challenger:duelPerson('loser',1),hasPassword:false}})
     if(p.endsWith('/duel/matches/duel-match'))return common({match:{matchId:'duel-match',roomId:'duel-room',mode:'BUZZER',revision:9,status:'FINISHED',phase:'FINISHED',totalQuestions:30,currentQuestionIndex:6,completedQuestionCount:5,roundId:null,questionId:null,questionToken:null,serverNow:now(),players:[duelPerson('winner',0),duelPerson('loser',1)],answers:[],question:null,questionResult:null,lastQuestionResult:null,result:duelReward(test==='duel-failed'?'REWARD_FAILED':'GRANTED')}})
     if(p.endsWith('/undercover-star/stats'))return common({stats:null})
     if(p.endsWith('/undercover-star/rooms'))return common({rooms:[],activeRoom:null,activeMatch:{matchId:'under-match',roomId:'under-room',status:'PLAYING'}})
     if(p.endsWith('/undercover-star/matches/under-match/private'))return common({privateState:privateUnder(snapshot)})
     if(p.endsWith('/undercover-star/matches/under-match/votes')){votes++;snapshot=under('VOTING',true);return common({snapshot,privateState:privateUnder(snapshot)})}
     if(p.endsWith('/undercover-star/matches/under-match'))return common({snapshot})
     return r.fulfill({status:404,json:{ok:false,error:'fixture route: '+p}})
    })
    const prefix='http://games-feedback.test/games/'
    const anim=locator=>locator.evaluate(el=>getComputedStyle(el).animationName)
    if(test==='guess'){
     await page.goto(prefix+'guess-song/play?session=guess-qa')
     await page.getByRole('button',{name:'样例歌曲 A'}).click()
     await page.getByRole('button',{name:'确认答案'}).click()
     const message=page.locator('[data-game-feedback=right]')
     await message.waitFor()
     assert.notEqual(await anim(message),'none')
     await message.getByText('COMBO ×2').waitFor()
     await page.locator('.guess-settlement').waitFor()
     await page.waitForFunction(()=>document.querySelector('.guess-settlement>strong [aria-hidden]')?.textContent==='270')
     assert.equal(answers,1)
    } else if(test.startsWith('duel')){
     await page.goto(prefix+'guess-song/duel?room=duel-room&viewer='+(test==='duel-loser'?'loser':'winner'))
     const screen=page.locator('[data-game-settlement=listen-duel]')
     await screen.waitFor()
     assert.equal(await screen.locator('[data-game-credit]').count(),test==='duel-winner'?1:0)
     if(test==='duel-winner')assert.notEqual(await anim(screen.locator('[data-game-credit]')),'none')
     if(test==='duel-loser')assert.equal(await anim(screen),'none')
     if(test==='duel-failed')await screen.getByText('奖励结算失败，挂号费未到账').waitFor()
    } else if(test==='undercover'){
     await page.goto(prefix+'undercover-star')
     const phase=page.locator('[data-game-phase=VOTING]')
     await phase.waitFor()
     assert.notEqual(await anim(phase),'none')
     await page.getByRole('button',{name:'样例玩家 1'}).click()
     await page.getByRole('button',{name:'确认提交'}).click()
     await page.locator('[data-game-feedback=vote-confirmed]').waitFor()
     assert.equal(votes,1)
     await page.screenshot({path:path.join(evidence,engine.name()+'-undercover-vote.png')})
     snapshot=under('FINISHED',true)
     await page.reload()
     await page.locator('[data-game-settlement=undercover]').waitFor()
     assert.equal(await page.locator('[data-game-credit]').count(),0)
    } else {
     await page.goto(prefix+'want-listen/play?session=want-qa')
     const correct=test!=='fragment'
     const button=page.getByRole('button',{name:correct?'样例曲名 A':'样例曲名 B',exact:true})
     await button.click()
     if(test==='false'){
      await page.getByText('合成网络拒绝').waitFor()
      assert.equal(await page.locator('[data-game-feedback]').count(),0)
      await button.click()
     }
     const feedback=page.locator('[data-game-feedback='+(correct?'right':'wrong')+']')
     await feedback.waitFor()
     assert.notEqual(await anim(feedback),'none')
     if(correct)await feedback.getByText('COMBO ×4').waitFor()
     else assert.equal(await feedback.getByText(/COMBO/).count(),0)
     await page.screenshot({path:path.join(evidence,engine.name()+'-'+test+'-answer.png')})
     await page.getByRole('button',{name:'暂停游戏'}).click()
     page.once('dialog',dialog=>dialog.accept())
     await page.getByRole('button',{name:'结束挑战',exact:true}).click()
     const settlement=page.locator('[data-game-settlement=want-listen]')
     await settlement.waitFor()
     await page.waitForFunction(()=>document.querySelector('[data-game-settlement=want-listen]>strong [aria-hidden]')?.textContent==='400')
     assert.notEqual(await anim(settlement),'none')
     assert.equal(answers,test==='false'?2:1)
    }
    assert.deepEqual(errors,[])
    await page.screenshot({path:path.join(evidence,engine.name()+'-'+test+'.png')})
    const video=page.video()
    await ctx.close()
    const file=await video.path()
    fs.renameSync(file,path.join(path.dirname(file),engine.name()+'-'+test+'-settlement.webm'))
    console.log(engine.name()+' '+test+' PASS')
   }
  }finally{await browser.close()}
 }
}
test('real game interfaces use only server-confirmed fixture feedback and settlement', {skip:process.env.GAME_CENTER_BROWSER_QA!=='1',timeout:150000}, main)
