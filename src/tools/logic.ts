// Bit positions (high to low) correspond to AB = 00, 01, 10, 11.
// Parse a bounded grammar, never evaluate user-supplied JavaScript.
export function compileLogic(formula:string){
  return ['00','01','10','11'].map(bits=>evaluateLogic(formula,bits)).join('');
}

export function evaluateLogic(formula:string,bits:string){
  if(!/^[01]{1,8}$/.test(bits))throw Error('Expected 1–8 binary inputs');
  if(formula.length>96) throw Error('Use at most 96 characters');
  const tokens=formula.toUpperCase().match(/[A-Z]+|[^\s]/g)??[];
  let i=0;
  function primary():number {
    const t=tokens[i++];
    if(t&&/^[A-H]$/.test(t)){
      const index=t.charCodeAt(0)-65;
      if(index>=bits.length)throw Error('Expected '+(bits.length===2?'A, B':'an available input')+', not '+t);
      return Number(bits[index]);
    }
    if(t==='0')return 0;
    if(t==='1')return 1;
    if(t==='!'||t==='NOT')return 1^primary();
    if(t==='('){
      const value=expression(1);
      if(tokens[i++]!==')') throw Error('Missing closing parenthesis');
      return value;
    }
    throw Error('Expected A, B, 0, 1, NOT or (expression)');
  }
  function expression(min:number):number {
    let value=primary();
    while(i<tokens.length){
      const op=tokens[i];
      const rank=op==='&'||op==='AND'?3:op==='^'||op==='XOR'?2:op==='|'||op==='OR'?1:0;
      if(rank<min) break;
      i++;
      const right=expression(rank+1);
      value=rank===3?value&right:rank===2?value^right:value|right;
    }
    return value;
  }
  const result=expression(1);
  if(i!==tokens.length) throw Error('Expected AND, XOR or OR');
  return result;
}

// Two input rails feed four independent mismatch detectors. Only enabled
// rows get an inverter under the elevated output bus.
export function circuit(bits:string,put:(x:number,y:number,z:number,block:string)=>void,
  points:Record<string,number[]>){
  const wire=(...directions:string[])=>'redstone_wire['+directions.filter(Boolean).map(d=>d+'=side').join(',')+']';
  for(const [axis,z,sign] of [['A',0,1],['B',10,-1]] as const){
    const facing=sign===1?'north':'south';
    const back=sign===1?'south':'north';
    points[axis]=[6,1,z];
    put(6,1,z,'lever[face=floor,facing=north,powered=false]');
    for(let x=0;x<=12;x++){
      put(x,1,z+sign,wire(x?'west':'',x<12?'east':'',x===6?facing:'',x%4===0?back:''));
      if(x%4) continue;
      const invert=((x/4) & (axis==='A'?2:1))!==0;
      put(x,1,z+2*sign,'repeater[facing='+facing+']');
      put(x,1,z+3*sign,'stone_bricks');
      put(x,1,z+4*sign,invert?'redstone_wall_torch[facing='+back+']':'repeater[facing='+facing+']');
    }
  }
  for(let i=0;i<4;i++){
    const x=4*i;
    put(x,1,5,wire('north','south','east'));
    put(x+1,1,5,'repeater[facing=west]');
    put(x+2,1,5,'stone_bricks');
    points['row'+i]=[x+1,1,5];
    if(bits[i]==='1') put(x+2,2,5,'redstone_torch');
  }
  for(let x=2;x<=14;x++){
    put(x,3,5,'smooth_stone');
    put(x,4,5,wire(x>2?'west':'',x<14?'east':'',x===8?'south':''));
  }
  put(8,3,6,'smooth_stone');
  put(8,4,6,'repeater[facing=north]');
  put(8,4,7,'redstone_lamp');
  points.output=[8,4,7];
}
