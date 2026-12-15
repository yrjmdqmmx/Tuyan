// Offline LaTeX subset -> native SVG (<text>, <line>, <path>, <circle>).
// No font outlines or external renderer: glyphs stay real text, so exported
// PDF / EPS / PPTX keep selectable, editable characters. Widths are estimated
// from per-class advance tables tuned for Times-like math fonts.
import {SVG_NS,setSvgAttribute} from './svgDocument.js';
import {svgEditBlockReason} from './svgLayers.js';

export const FORMULA_ATTR='data-tuyan-formula',FORMULA_SIZE='data-tuyan-formula-size';
export const FORMULA_FONT="'Times New Roman', 'STIX Two Math', 'Cambria Math', 'Latin Modern Math', serif";
const fail=message=>{throw new Error(message);};

const GREEK={alpha:'α',beta:'β',gamma:'γ',delta:'δ',epsilon:'ϵ',varepsilon:'ε',zeta:'ζ',eta:'η',theta:'θ',vartheta:'ϑ',iota:'ι',kappa:'κ',lambda:'λ',mu:'μ',nu:'ν',xi:'ξ',omicron:'ο',pi:'π',varpi:'ϖ',rho:'ρ',varrho:'ϱ',sigma:'σ',varsigma:'ς',tau:'τ',upsilon:'υ',phi:'ϕ',varphi:'φ',chi:'χ',psi:'ψ',omega:'ω',
  Alpha:'Α',Beta:'Β',Gamma:'Γ',Delta:'Δ',Epsilon:'Ε',Zeta:'Ζ',Eta:'Η',Theta:'Θ',Iota:'Ι',Kappa:'Κ',Lambda:'Λ',Mu:'Μ',Nu:'Ν',Xi:'Ξ',Omicron:'Ο',Pi:'Π',Rho:'Ρ',Sigma:'Σ',Tau:'Τ',Upsilon:'Υ',Phi:'Φ',Chi:'Χ',Psi:'Ψ',Omega:'Ω'};
const SYMBOLS={
  pm:['±','bin'],mp:['∓','bin'],times:['×','bin'],div:['÷','bin'],cdot:['·','bin'],ast:['∗','bin'],star:['⋆','bin'],circ:['∘','bin'],bullet:['•','bin'],cup:['∪','bin'],cap:['∩','bin'],oplus:['⊕','bin'],otimes:['⊗','bin'],odot:['⊙','bin'],wedge:['∧','bin'],land:['∧','bin'],vee:['∨','bin'],lor:['∨','bin'],setminus:['∖','bin'],
  le:['≤','rel'],leq:['≤','rel'],ge:['≥','rel'],geq:['≥','rel'],neq:['≠','rel'],ne:['≠','rel'],approx:['≈','rel'],sim:['∼','rel'],simeq:['≃','rel'],cong:['≅','rel'],equiv:['≡','rel'],propto:['∝','rel'],ll:['≪','rel'],gg:['≫','rel'],in:['∈','rel'],notin:['∉','rel'],ni:['∋','rel'],subset:['⊂','rel'],supset:['⊃','rel'],subseteq:['⊆','rel'],supseteq:['⊇','rel'],perp:['⊥','rel'],parallel:['∥','rel'],mid:['∣','rel'],
  to:['→','rel'],rightarrow:['→','rel'],leftarrow:['←','rel'],gets:['←','rel'],leftrightarrow:['↔','rel'],Rightarrow:['⇒','rel'],Leftarrow:['⇐','rel'],Leftrightarrow:['⇔','rel'],longrightarrow:['⟶','rel'],longleftarrow:['⟵','rel'],longleftrightarrow:['⟷','rel'],uparrow:['↑','rel'],downarrow:['↓','rel'],updownarrow:['↕','rel'],rightleftharpoons:['⇌','rel'],leftrightharpoons:['⇋','rel'],mapsto:['↦','rel'],implies:['⟹','rel'],iff:['⟺','rel'],
  infty:['∞','ord'],partial:['∂','ord'],nabla:['∇','ord'],forall:['∀','ord'],exists:['∃','ord'],emptyset:['∅','ord'],varnothing:['∅','ord'],angle:['∠','ord'],degree:['°','ord'],prime:['′','ord'],hbar:['ℏ','ord'],ell:['ℓ','ord'],Re:['ℜ','ord'],Im:['ℑ','ord'],aleph:['ℵ','ord'],
  ldots:['…','ord'],cdots:['⋯','ord'],dots:['…','ord'],vdots:['⋮','ord'],ddots:['⋱','ord'],AA:['Å','ord'],triangle:['△','ord'],square:['□','ord'],neg:['¬','ord'],lnot:['¬','ord'],top:['⊤','ord'],bot:['⊥','ord'],dagger:['†','ord'],ddagger:['‡','ord'],checkmark:['✓','ord'],
  langle:['⟨','open'],rangle:['⟩','close'],lbrace:['{','open'],rbrace:['}','close'],lfloor:['⌊','open'],rfloor:['⌋','close'],lceil:['⌈','open'],rceil:['⌉','close'],vert:['|','ord'],Vert:['‖','ord'],
};
const BIG_OPS={sum:'∑',prod:'∏',coprod:'∐',int:'∫',iint:'∬',iiint:'∭',oint:'∮',bigcup:'⋃',bigcap:'⋂',bigoplus:'⨁',bigotimes:'⨂'};
const LIMIT_OPS=new Set(['sum','prod','coprod','bigcup','bigcap','bigoplus','bigotimes']);
const FUNCTIONS=new Set(['sin','cos','tan','cot','sec','csc','arcsin','arccos','arctan','sinh','cosh','tanh','log','ln','lg','exp','max','min','sup','inf','det','dim','ker','deg','arg','gcd','Pr','lim','liminf','limsup']);
const LIMIT_FUNCS=new Set(['lim','max','min','sup','inf','liminf','limsup','det','gcd','Pr']);
const SPACES={',':.167,':':.222,'>':.222,';':.278,'!':-.167,' ':.25,quad:1,qquad:2,enspace:.5,thinspace:.167,medspace:.222,thickspace:.278};
const ACCENTS=new Set(['hat','widehat','tilde','widetilde','dot','ddot','bar','overline','vec','overrightarrow','underline','check','breve']);
const FONTS={mathrm:'rm',mathbf:'bf',boldsymbol:'bfit',bm:'bfit',mathit:'it',mathcal:'cal',mathscr:'cal',mathbb:'bb',mathsf:'sf',mathtt:'tt'};
const TEXT_FONTS={text:'text',textrm:'text',mbox:'text',textbf:'textbf',textit:'textit',textsf:'textsf',operatorname:'op'};
const IGNORED=new Set(['displaystyle','textstyle','scriptstyle','limits','nolimits','left.','right.','nonumber']);
const ESCAPED={'{':['{','open'],'}':['}','close'],'%':['%','ord'],'#':['#','ord'],'&':['&','ord'],'_':['_','ord'],'$':['$','ord'],'|':['‖','ord']};
const SCRIPT_CAPS={A:'𝒜',B:'ℬ',C:'𝒞',D:'𝒟',E:'ℰ',F:'ℱ',G:'𝒢',H:'ℋ',I:'ℐ',J:'𝒥',K:'𝒦',L:'ℒ',M:'ℳ',N:'𝒩',O:'𝒪',P:'𝒫',Q:'𝒬',R:'ℛ',S:'𝒮',T:'𝒯',U:'𝒰',V:'𝒱',W:'𝒲',X:'𝒳',Y:'𝒴',Z:'𝒵'};
const DOUBLE_STRUCK={C:'ℂ',H:'ℍ',N:'ℕ',P:'ℙ',Q:'ℚ',R:'ℝ',Z:'ℤ',E:'𝔼',1:'𝟙'};

/** Splits LaTeX into command / brace / script / character tokens. */
export function tokenizeLatex(source) {
  const text=String(source??''),tokens=[];
  if(text.length>2000)fail('公式过长（最多 2000 个字符）。');
  for(let i=0;i<text.length;){
    const c=text[i];
    if(c==='\\'){
      const rest=text.slice(i+1),word=rest.match(/^[A-Za-z]+/);
      if(word){tokens.push({t:'cmd',v:word[0]});i+=1+word[0].length;continue;}
      if(!rest)fail('公式以反斜杠结尾。');
      const next=String.fromCodePoint(rest.codePointAt(0));tokens.push({t:'cmd',v:next});i+=1+next.length;continue;
    }
    if('{}^_[]'.includes(c)){tokens.push({t:c});i++;continue;}
    if(/\s/.test(c)){if(tokens.at(-1)?.t!=='space')tokens.push({t:'space'});i++;continue;}
    const char=String.fromCodePoint(text.codePointAt(i));tokens.push({t:'char',v:char});i+=char.length;
  }
  return tokens;
}

const CLASS_OF=c=>'+-*'.includes(c)?'bin':'=<>:'.includes(c)?'rel':',;'.includes(c)?'punct':'([⟨'.includes(c)?'open':')]⟩'.includes(c)?'close':'ord';
const DISPLAY_CHAR={'-':'−','*':'∗',"'":'′'};

/** Parses LaTeX into a small math AST. Unknown commands throw readable errors. */
export function parseLatex(source) {
  const tokens=tokenizeLatex(source);let pos=0;
  const peek=()=>tokens[pos];
  const skipSpace=()=>{while(peek()?.t==='space')pos++;};
  function rawGroup() {
    skipSpace();
    if(peek()?.t!=='{'){const tok=tokens[pos++];if(!tok)fail('命令缺少参数。');return tok.t==='char'?tok.v:tok.t==='cmd'?`\\${tok.v}`:'';}
    pos++;let depth=1,out='';
    while(pos<tokens.length){
      const tok=tokens[pos++];
      if(tok.t==='{'){depth++;out+='{';continue;}
      if(tok.t==='}'){if(--depth===0)return out;out+='}';continue;}
      out+=tok.t==='char'?tok.v:tok.t==='space'?' ':tok.t==='cmd'?(ESCAPED[tok.v]?.[0]??(tok.v===' '?' ':`\\${tok.v}`)):tok.t;
    }
    fail('花括号未闭合。');
  }
  function argument() {
    skipSpace();
    const tok=peek();
    if(!tok)fail('命令缺少参数。');
    if(tok.t==='{'){pos++;const body=list(['}']);if(peek()?.t!=='}')fail('花括号未闭合。');pos++;return {type:'group',body};}
    if(tok.t==='}'||tok.t==='^'||tok.t==='_')fail('命令缺少参数。');
    return atom();
  }
  function delimiter() {
    skipSpace();const tok=tokens[pos++];
    if(!tok)fail('\\left / \\right 缺少括号。');
    if(tok.t==='char')return tok.v==='.'?'':tok.v;
    if(tok.t==='['||tok.t===']')return tok.t;
    if(tok.t==='cmd'){if(ESCAPED[tok.v])return ESCAPED[tok.v][0];if(SYMBOLS[tok.v])return SYMBOLS[tok.v][0];}
    fail('不支持的 \\left / \\right 括号。');
  }
  function atom() {
    const tok=tokens[pos++];
    if(tok.t==='char'){
      const text=DISPLAY_CHAR[tok.v]||tok.v;
      return {type:'sym',text,cls:CLASS_OF(tok.v),italic:/^[A-Za-z]$/.test(tok.v)};
    }
    if(tok.t==='['||tok.t===']')return {type:'sym',text:tok.t,cls:tok.t==='['?'open':'close'};
    if(tok.t==='{'){const body=list(['}']);if(peek()?.t!=='}')fail('花括号未闭合。');pos++;return {type:'group',body};}
    if(tok.t!=='cmd')fail('公式结构不完整。');
    const name=tok.v;
    if(GREEK[name])return {type:'sym',text:GREEK[name],cls:'ord',italic:/^[a-z]/.test(name)};
    if(SYMBOLS[name])return {type:'sym',text:SYMBOLS[name][0],cls:SYMBOLS[name][1],name};
    if(ESCAPED[name])return {type:'sym',text:ESCAPED[name][0],cls:ESCAPED[name][1]};
    if(BIG_OPS[name])return {type:'bigop',text:BIG_OPS[name],limits:LIMIT_OPS.has(name)};
    if(FUNCTIONS.has(name))return {type:'func',text:name,limits:LIMIT_FUNCS.has(name)};
    if(name in SPACES)return {type:'space',em:SPACES[name]};
    if(name==='\\')return {type:'space',em:1};
    if(['frac','dfrac','tfrac','cfrac'].includes(name))return {type:'frac',num:argument(),den:argument()};
    if(name==='binom'||name==='tbinom'||name==='dbinom')return {type:'leftright',open:'(',close:')',body:[{type:'frac',num:argument(),den:argument(),noBar:true}]};
    if(name==='sqrt'){
      skipSpace();let index=null;
      if(peek()?.t==='['){pos++;const body=list([']']);if(peek()?.t!==']')fail('根号次数缺少 ]。');pos++;index={type:'group',body};}
      return {type:'sqrt',body:argument(),index};
    }
    if(ACCENTS.has(name))return {type:'accent',accent:name,body:argument()};
    if(FONTS[name])return {type:'font',font:FONTS[name],body:argument()};
    if(TEXT_FONTS[name]){const text=rawGroup();return TEXT_FONTS[name]==='op'?{type:'func',text,limits:false}:{type:'text',text,font:TEXT_FONTS[name]};}
    if(name==='left'){
      const open=delimiter(),body=list(['right']);
      if(peek()?.t!=='cmd'||peek().v!=='right')fail('\\left 缺少对应的 \\right。');
      pos++;return {type:'leftright',open,close:delimiter(),body};
    }
    if(name==='right')fail('\\right 缺少对应的 \\left。');
    if(IGNORED.has(name))return {type:'space',em:0};
    fail(`暂不支持命令 \\${name}`);
  }
  function list(stops=[]) {
    const atoms=[];
    for(;;){
      skipSpace();
      const tok=peek();
      if(!tok||stops.includes(tok.t)||(tok.t==='cmd'&&stops.includes(tok.v)))return atoms;
      if(tok.t==='}')fail('多余的右花括号。');
      if(tok.t==='char'&&tok.v==="'"&&atoms.length){
        // f' is a superscript prime, not a baseline apostrophe.
        pos++;const base=atoms.at(-1),script=base.type==='scripts'?base:{type:'scripts',base,sup:null,sub:null};
        script.sup=script.sup?{type:'group',body:[script.sup,{type:'sym',text:'′',cls:'ord'}]}:{type:'sym',text:'′',cls:'ord'};
        atoms[atoms.length-1]=script;continue;
      }
      if(tok.t==='^'||tok.t==='_'){
        // A script with no base attaches to an empty box, as in {}^{14}C.
        atoms.push({type:'group',body:[]});
      }else if(tok.t==='cmd'&&(tok.v==='limits'||tok.v==='nolimits')){
        pos++;const prev=atoms.at(-1);if(prev&&['bigop','func'].includes(prev.type))prev.limits=tok.v==='limits';continue;
      }else atoms.push(atom());
      for(;;){
        skipSpace();const next=peek();
        if(next?.t!=='^'&&next?.t!=='_')break;
        pos++;
        const base=atoms.at(-1),script=base.type==='scripts'?base:{type:'scripts',base,sup:null,sub:null};
        const key=next.t==='^'?'sup':'sub';
        if(script[key])fail(next.t==='^'?'上标重复，请用花括号分组。':'下标重复，请用花括号分组。');
        script[key]=argument();atoms[atoms.length-1]=script;
      }
    }
  }
  const body=list();
  if(pos<tokens.length)fail(tokens[pos].t==='}'?'多余的右花括号。':'公式结构不完整。');
  if(!body.length)fail('请输入公式。');
  return body;
}

// ---- layout -------------------------------------------------------------
const NARROW="iljI|!.,:;'′·";
function advance(ch) {
  const c=ch.codePointAt(0);
  if(NARROW.includes(ch))return .28;
  if('∫∮'.includes(ch))return .38;
  if(ch==='∬')return .62;
  if(ch==='∭')return .86;
  if('ftr'.includes(ch))return .34;
  if('()[]{}⟨⟩⌊⌋⌈⌉'.includes(ch))return .34;
  if('mwMW'.includes(ch))return .8;
  if(/[A-Z]/.test(ch))return .66;
  if(/[a-z0-9]/.test(ch))return .5;
  if(c>=0x391&&c<=0x3a9)return .66;
  if(c>=0x3b1&&c<=0x3f6)return .52;
  if((c>=0x2190&&c<=0x21ff)||(c>=0x27f0&&c<=0x27ff))return 1;
  if('+−=<>±∓×÷≤≥≠≈∼≃≅≡∝∈∉∋⊂⊃⊆⊇∪∩⊕⊗⊙∧∨∖∗⋆'.includes(ch))return .64;
  if('∞∇∀∃∅△□'.includes(ch))return .74;
  if('…⋯'.includes(ch))return .92;
  if('∂ℓℏ°∘•'.includes(ch))return .48;
  if(c>=0x2e80||(c>=0xff00&&c<=0xffef))return 1;
  if(c>=0x1d400)return .7;
  return .6;
}
export function estimateTextWidth(text,size,{bold=false,italic=false}={}) {
  let w=0;for(const ch of text)w+=advance(ch);
  return (w*(bold?1.06:1)+(italic?.04:0))*size;
}
const box=(w=0,h=0,d=0,items=[],extra={})=>({w,h,d,items,...extra});
function shift(items,dx,dy) {
  return items.map(item=>item.type==='text'?{...item,x:item.x+dx,y:item.y+dy}:item.type==='line'?{...item,x1:item.x1+dx,x2:item.x2+dx,y1:item.y1+dy,y2:item.y2+dy}:item.type==='circle'?{...item,cx:item.cx+dx,cy:item.cy+dy}:{...item,dx:(item.dx||0)+dx,dy:(item.dy||0)+dy});
}
function mapChars(text,font) {
  if(font==='cal')return [...text].map(c=>SCRIPT_CAPS[c]||c).join('');
  if(font==='bb')return [...text].map(c=>DOUBLE_STRUCK[c]||c).join('');
  return text;
}
function textBox(text,size,style={}) {
  const w=estimateTextWidth(text,size,style);
  return box(w,.7*size,.22*size,[{type:'text',x:0,y:0,text,size,...style}],{italic:!!style.italic});
}
function styleFor(atom,font) {
  if(!font)return {italic:!!atom.italic};
  if(font==='rm'||font==='sf'||font==='tt'||font==='bb'||font==='cal')return {italic:false,family:font==='sf'?'sans-serif':font==='tt'?'monospace':undefined};
  if(font==='bf')return {bold:true,italic:false};
  if(font==='bfit')return {bold:true,italic:!!atom.italic};
  if(font==='it')return {italic:/[A-Za-z]/.test(atom.text)};
  return {italic:!!atom.italic};
}
const SPACING={bin:.222,rel:.278};
function layoutList(atoms,ctx) {
  const boxes=[];let previous=null;
  for(const atom of atoms){
    let cls=atomClass(atom);
    if(cls==='bin'&&(!previous||['bin','rel','open','punct','op-start'].includes(previous)))cls='ord';
    boxes.push({b:layout(atom,ctx),cls});previous=cls;
  }
  if(boxes.at(-1)?.cls==='bin')boxes.at(-1).cls='ord';
  const scriptStyle=ctx.size<ctx.base*.8;
  let x=0,h=0,d=0;const items=[];
  boxes.forEach(({b,cls},i)=>{
    const prev=boxes[i-1]?.cls;
    if(i>0&&!scriptStyle){
      if(cls==='bin'||prev==='bin')x+=SPACING.bin*ctx.size;
      else if(cls==='rel'||prev==='rel')x+=SPACING.rel*ctx.size;
      else if(prev==='punct')x+=.167*ctx.size;
      else if((prev==='op'||prev==='func')&&cls!=='open'&&cls!=='rel')x+=.167*ctx.size;
    }
    items.push(...shift(b.items,x,0));x+=b.w;h=Math.max(h,b.h);d=Math.max(d,b.d);
  });
  const last=boxes.at(-1)?.b;
  return box(x,h,d,items,{italic:boxes.length===1&&!!last?.italic});
}
function atomClass(atom) {
  if(atom.type==='sym')return atom.cls;
  if(atom.type==='bigop')return 'op';
  if(atom.type==='func')return 'func';
  if(atom.type==='scripts')return atomClass(atom.base);
  if(atom.type==='leftright')return 'inner';
  return 'ord';
}
const scriptSize=ctx=>Math.max(ctx.base*.5,ctx.size*.7);
function layout(atom,ctx) {
  const s=ctx.size,stroke=Math.max(.6,s*.05);
  switch(atom.type){
    case 'sym':{
      const text=ctx.font==='cal'||ctx.font==='bb'?mapChars(atom.text,ctx.font):atom.text;
      return textBox(text,s,styleFor(atom,ctx.font));
    }
    case 'text':return textBox(atom.text,s,{italic:atom.font==='textit',bold:atom.font==='textbf',family:atom.font==='textsf'?'sans-serif':undefined});
    case 'func':return textBox(atom.text,s,{italic:false});
    case 'space':return box(atom.em*s,0,0,[]);
    case 'group':return layoutList(atom.body,ctx);
    case 'font':return layoutList(atom.body.type==='group'?atom.body.body:[atom.body],{...ctx,font:atom.font});
    case 'bigop':{
      // Centre the enlarged glyph on the math axis (0.25 em above the baseline).
      const big=s*(atom.limits?1.35:1.5),b=textBox(atom.text,big,{italic:false});
      return box(b.w,.5*big+.25*s,.5*big-.25*s,shift(b.items,0,.25*big-.25*s),{op:true});
    }
    case 'frac':{
      const inner={...ctx,size:Math.max(ctx.base*.5,ctx.depth?s*.75:s*.85),depth:(ctx.depth||0)+1};
      const num=layout(atom.num,inner),den=layout(atom.den,inner),pad=.1*s,axis=.25*s,gap=.12*s,t=stroke;
      const w=Math.max(num.w,den.w)+pad*2;
      const numY=-(axis+t/2+gap+num.d),denY=-axis+t/2+gap+den.h;
      const items=[...shift(num.items,(w-num.w)/2,numY),...shift(den.items,(w-den.w)/2,denY)];
      if(!atom.noBar)items.push({type:'line',x1:pad*.5,y1:-axis,x2:w-pad*.5,y2:-axis,width:t});
      return box(w,-numY+num.h,Math.max(0,denY+den.d),items);
    }
    case 'sqrt':{
      const body=layout(atom.body,ctx),gap=.12*s,t=stroke,top=-(body.h+gap+t/2),bottom=Math.max(body.d,.05*s);
      const mid=bottom-(bottom-top)*.42,hook=.45*s;
      let items=[],offset=0,index=null;
      if(atom.index){index=layout(atom.index,{...ctx,size:Math.max(ctx.base*.45,s*.55),depth:(ctx.depth||0)+1});offset=Math.max(0,index.w-.3*s);}
      items.push({type:'path',d:`M ${offset} ${mid} L ${offset+.1*s} ${mid-.06*s} L ${offset+.25*s} ${bottom} L ${offset+hook} ${top} L ${offset+hook+.08*s+body.w+.06*s} ${top}`,width:t});
      items.push(...shift(body.items,offset+hook+.08*s,0));
      if(index)items.push(...shift(index.items,offset+.28*s-index.w,mid-.12*s-index.d));
      const h=Math.max(-top+t/2,index?-(mid-.12*s-index.d)+index.h:0);
      return box(offset+hook+.08*s+body.w+.08*s,h,bottom+t/2,items);
    }
    case 'accent':{
      const body=layout(atom.body,ctx),t=stroke*.85,skew=body.italic?.08*s:0,cx=body.w/2+skew,top=-(body.h+.06*s),items=[...body.items];
      const w=Math.max(body.w,.3*s),half=Math.min(w/2,.18*s);
      const a=atom.accent;let h=body.h+.2*s,d=body.d;
      if(a==='hat'||a==='widehat')items.push({type:'path',d:`M ${cx-half} ${top} L ${cx} ${top-.13*s} L ${cx+half} ${top}`,width:t});
      else if(a==='check')items.push({type:'path',d:`M ${cx-half} ${top-.13*s} L ${cx} ${top} L ${cx+half} ${top-.13*s}`,width:t});
      else if(a==='breve')items.push({type:'path',d:`M ${cx-half} ${top-.12*s} Q ${cx} ${top+.04*s} ${cx+half} ${top-.12*s}`,width:t});
      else if(a==='tilde'||a==='widetilde')items.push({type:'path',d:`M ${cx-half} ${top-.04*s} C ${cx-half/2} ${top-.16*s} ${cx-half/4} ${top+.02*s} ${cx} ${top-.06*s} S ${cx+half/2} ${top-.16*s} ${cx+half} ${top-.08*s}`,width:t});
      else if(a==='bar'||a==='overline')items.push({type:'line',x1:a==='bar'?cx-Math.max(half,body.w/2):0,y1:top-.04*s,x2:a==='bar'?cx+Math.max(half,body.w/2):body.w,y2:top-.04*s,width:t});
      else if(a==='vec'||a==='overrightarrow'){
        const x1=a==='vec'?cx-half:0,x2=a==='vec'?cx+half:body.w,y=top-.06*s;
        items.push({type:'line',x1,y1:y,x2,y2:y,width:t},{type:'path',d:`M ${x2-.1*s} ${y-.07*s} L ${x2} ${y} L ${x2-.1*s} ${y+.07*s}`,width:t});
      }
      else if(a==='dot')items.push({type:'circle',cx,cy:top-.06*s,r:.045*s});
      else if(a==='ddot')items.push({type:'circle',cx:cx-.09*s,cy:top-.06*s,r:.045*s},{type:'circle',cx:cx+.09*s,cy:top-.06*s,r:.045*s});
      else if(a==='underline'){items.push({type:'line',x1:0,y1:body.d+.08*s,x2:body.w,y2:body.d+.08*s,width:t});h=body.h;d=body.d+.12*s;}
      return box(body.w,h,d,items,{italic:body.italic});
    }
    case 'leftright':{
      const body=layoutList(atom.body,ctx),total=body.h+body.d,fs=Math.max(s,total*1.05),centre=(body.d-body.h)/2;
      const delim=text=>{if(!text)return box(0,0,0,[]);const b=textBox(text,fs,{italic:false});return box(b.w,0,0,shift(b.items,0,centre+.25*fs));};
      const open=delim(atom.open),close=delim(atom.close),pad=.04*s;
      const items=[...open.items,...shift(body.items,open.w+pad,0),...shift(close.items,open.w+body.w+pad*2,0)];
      return box(open.w+body.w+close.w+pad*2,Math.max(body.h,-centre+fs*.55),Math.max(body.d,centre+fs*.25),items);
    }
    case 'scripts':{
      const base=layout(atom.base,ctx),inner={...ctx,size:scriptSize(ctx),depth:(ctx.depth||0)+1};
      const sup=atom.sup?layout(atom.sup,{...inner,superscript:true}):null,sub=atom.sub?layout(atom.sub,inner):null;
      const limits=(atom.base.type==='bigop'||atom.base.type==='func')&&atom.base.limits;
      if(limits){
        const w=Math.max(base.w,sup?.w||0,sub?.w||0),gap=.1*s,items=shift(base.items,(w-base.w)/2,0);
        let h=base.h,d=base.d;
        if(sup){const y=-(base.h+gap+sup.d);items.push(...shift(sup.items,(w-sup.w)/2,y));h=-y+sup.h;}
        if(sub){const y=base.d+gap+sub.h;items.push(...shift(sub.items,(w-sub.w)/2,y));d=y+sub.d;}
        return box(w,h,d,items);
      }
      const italic=base.italic?.06*s:0,big=atom.base.type==='bigop';
      // Degree signs and primes already sit high in the em box.
      const mark=sup?.items.length===1&&['°','′','″','∗','*'].includes(sup.items[0].text);
      let up=sup?(mark?.12*s:Math.max(.42*s,base.h-.36*s)):0,down=sub?Math.max(.2*s,base.d*.6+.1*s):0;
      if(big){up=Math.max(up,base.h-.3*s);down=Math.max(down,base.d+.1*s);}
      if(sup&&sub){const clearance=(up-sup.d)-(sub.h-down);if(clearance<.1*s)down+=.1*s-clearance;}
      const items=[...base.items];
      if(sup)items.push(...shift(sup.items,base.w+italic+(big?.04*s:0),-up));
      if(sub)items.push(...shift(sub.items,base.w+(big?-.12*s:0),down));
      const w=base.w+Math.max(sup?sup.w+italic:0,sub?sub.w:0)+.04*s;
      return box(w,Math.max(base.h,sup?up+sup.h:0),Math.max(base.d,sub?down+sub.d:0),items);
    }
    default:fail('公式结构不完整。');
  }
}
/** Resolves `^\circ` to a degree sign, as chemists and physicists mean it. */
function normalise(atoms,superscript=false) {
  return atoms.map(atom=>{
    if(atom.type==='sym'&&atom.name==='circ'&&superscript)return {...atom,text:'°',cls:'ord'};
    if(atom.type==='scripts')return {...atom,base:normalise([atom.base])[0],sup:atom.sup&&normalise([atom.sup],true)[0],sub:atom.sub&&normalise([atom.sub])[0]};
    if(atom.type==='group')return {...atom,body:normalise(atom.body,superscript)};
    if(['font'].includes(atom.type))return {...atom,body:normalise([atom.body],superscript)[0]};
    if(atom.type==='frac')return {...atom,num:normalise([atom.num])[0],den:normalise([atom.den])[0]};
    if(atom.type==='sqrt')return {...atom,body:normalise([atom.body])[0],index:atom.index&&normalise([atom.index])[0]};
    if(atom.type==='accent')return {...atom,body:normalise([atom.body])[0]};
    if(atom.type==='leftright')return {...atom,body:normalise(atom.body)};
    return atom;
  });
}
/** Lays out a formula; coordinates are relative to the baseline start. */
export function layoutLatex(source,{size=24}={}) {
  if(!(size>0&&size<=1000))fail('公式字号无效。');
  const ast=normalise(parseLatex(source));
  const result=layoutList(ast,{size,base:size,depth:0});
  const round=v=>Number(v.toFixed(3));
  return {width:round(result.w),ascent:round(result.h),descent:round(result.d),items:result.items,size};
}
const fmt=v=>String(Number(v.toFixed(3)));
/** Builds a <g data-tuyan-formula> for a document; `color` paints text and strokes. */
export function createFormulaNode(doc,source,{size=24,color='#1f2933',x=0,y=0}={}) {
  const layout=layoutLatex(source,{size});
  const g=doc.createElementNS(SVG_NS,'g');
  g.setAttribute(FORMULA_ATTR,String(source));g.setAttribute(FORMULA_SIZE,fmt(size));
  g.setAttribute('transform',`translate(${fmt(x)} ${fmt(y)})`);
  g.setAttribute('font-family',FORMULA_FONT);g.setAttribute('fill',color);
  for(const item of layout.items){
    let node;
    if(item.type==='text'){
      if(!item.text)continue;
      node=doc.createElementNS(SVG_NS,'text');
      for(const [k,v] of Object.entries({x:fmt(item.x),y:fmt(item.y),'font-size':fmt(item.size),...(item.italic?{'font-style':'italic'}:{}),...(item.bold?{'font-weight':'700'}:{}),...(item.family?{'font-family':item.family}:{})}))node.setAttribute(k,v);
      node.textContent=item.text;
    }else if(item.type==='line'){
      node=doc.createElementNS(SVG_NS,'line');
      for(const [k,v] of Object.entries({x1:fmt(item.x1),y1:fmt(item.y1),x2:fmt(item.x2),y2:fmt(item.y2),stroke:color,'stroke-width':fmt(item.width),'stroke-linecap':'butt'}))node.setAttribute(k,v);
    }else if(item.type==='circle'){
      node=doc.createElementNS(SVG_NS,'circle');
      for(const [k,v] of Object.entries({cx:fmt(item.cx),cy:fmt(item.cy),r:fmt(item.r)}))node.setAttribute(k,v);
    }else{
      node=doc.createElementNS(SVG_NS,'path');
      const d=item.d.replace(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g,v=>fmt(Number(v)));
      for(const [k,v] of Object.entries({d,fill:'none',stroke:color,'stroke-width':fmt(item.width),'stroke-linejoin':'round','stroke-linecap':'round',...(item.dx||item.dy?{transform:`translate(${fmt(item.dx||0)} ${fmt(item.dy||0)})`}:{})}))node.setAttribute(k,v);
    }
    g.append(node);
  }
  return {node:g,layout};
}
/** Standalone SVG markup, used for the dialog preview and tests. */
export function latexToSvg(source,{size=24,color='#1f2933',padding=4}={}) {
  const doc=new window.DOMParser().parseFromString(`<svg xmlns="${SVG_NS}"/>`,'image/svg+xml'),root=doc.documentElement;
  const {node,layout}=createFormulaNode(doc,source,{size,color,x:padding,y:padding+layoutLatex(source,{size}).ascent});
  const w=layout.width+padding*2,h=layout.ascent+layout.descent+padding*2;
  root.setAttribute('viewBox',`0 0 ${fmt(w)} ${fmt(h)}`);root.setAttribute('width',fmt(w));root.setAttribute('height',fmt(h));
  root.append(node);
  return new window.XMLSerializer().serializeToString(root);
}
/**
 * Inserts a formula centred in the viewBox (or at x/y baseline).
 * @param {SVGSVGElement} root
 * @param {string} source
 * @param {{size?: number, color?: string, x?: number, y?: number, parent?: Element}} [options]
 */
export function insertFormula(root,source,{size,color,x,y,parent}={}) {
  const [vx,vy,vw,vh]=root.getAttribute('viewBox').split(/[ ,]+/).map(Number);
  const fontSize=size||Math.max(14,Math.round(Math.min(vw,vh)*.05));
  const measured=layoutLatex(source,{size:fontSize});
  const left=x??vx+vw/2-measured.width/2,baseline=y??vy+vh/2+(measured.ascent-measured.descent)/2;
  const {node}=createFormulaNode(root.ownerDocument,source,{size:fontSize,color,x:left,y:baseline});
  (parent||root).append(node);
  return node;
}
/** Re-layout keeps the authored group (including references and transforms).
 * A size-only change also keeps stable identities of corresponding glyphs. */
export function replaceFormula(node,source,size=Number(node?.getAttribute(FORMULA_SIZE))||24) {
  if(!node?.hasAttribute(FORMULA_ATTR))fail('所选对象不是公式。');
  // A deep selection may only name one glyph. Reflow affects all siblings.
  const blocked=svgEditBlockReason(node);
  if(blocked)fail(blocked);
  const color=node.getAttribute('fill')||'#1f2933';
  const {node:next}=createFormulaNode(node.ownerDocument,source,{size,color});
  if(source===node.getAttribute(FORMULA_ATTR)){
    [...next.children].forEach((child,i)=>{
      const old=node.children[i];
      if(old?.localName!==child.localName)return;
      for(const name of ['id','data-tuyan-id','class','style','font-family','font-weight','font-style','fill']){
        if(old.hasAttribute(name))child.setAttribute(name,old.getAttribute(name));
      }
    });
  }
  node.setAttribute(FORMULA_ATTR,source);
  node.setAttribute(FORMULA_SIZE,fmt(size));
  node.replaceChildren(...next.childNodes);
  // Match selectors only after attaching the glyphs to their original group.
  if(node.ownerDocument.querySelector('style')||node.querySelector('text[style]')){
    for(const text of node.querySelectorAll('text'))setSvgAttribute(text,'font-size',text.getAttribute('font-size'));
  }
  return node;
}
