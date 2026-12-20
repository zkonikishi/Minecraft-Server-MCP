import type {ServerConfig} from './config.js';

export const languages=['en-US','zh-CN','zh-TW','ja-JP','ko-KR'] as const;
export type Language=typeof languages[number];
export const uiChoices=['auto',...languages] as const;
export function normalizeLanguage(input:string):Language|undefined{
  const tag=input.split(/[.@]/)[0].toLowerCase().replaceAll('_','-');
  if(/^zh-(tw|hk|mo|hant)(-|$)/.test(tag))return 'zh-TW';
  const langs:Record<string,Language>={zh:'zh-CN',en:'en-US',ja:'ja-JP',ko:'ko-KR'};
  const base=tag.split('-')[0];
  return Object.hasOwn(langs,base)?langs[base]:undefined;
}
export function uiLanguage(config?:Pick<ServerConfig,'language'|'locale'>,env:Record<string,string|undefined>=process.env):Language{
  const pref=config?.language;
  if(pref&&pref!=='auto')return pref;
  const system=env.LC_ALL||env.LC_MESSAGES||env.LANG||Intl.DateTimeFormat().resolvedOptions().locale;
  return normalizeLanguage(pref==='auto'?system:config?.locale??system)??'en-US';
}
type Row=readonly [string,string,string,string,string];
const rows={
  welcome:['Preview first. Ask before building.','先预览，确认后再施工。','先預覽，確認後再施工。','プレビュー後、確認を得てから施工します。','미리 본 후 확인을 받고 건설합니다.'],
  policy_denied:['Access policy denied this action.','访问策略不允许此操作。','存取原則不允許此操作。','この操作はアクセス設定で禁止されています。','접근 정책상 허용되지 않습니다.'],
  busy:['Another action is running.','其他操作正在进行，请稍候。','其他操作正在進行，請稍候。','別の操作を実行中です。','다른 작업이 진행 중입니다.'],
  invalid_arguments:['Invalid arguments.','参数无效，请检查输入。','參數無效，請檢查輸入。','入力値を確認してください。','입력값을 확인하세요.'],
  capability_denied:['Unavailable on this connection.','当前连接不支持此操作。','目前的連線不支援此操作。','現在の接続では利用できません。','현재 연결에서 지원되지 않습니다.'],
  not_connected:['Not connected.','尚未连接到服务器。','尚未連線至伺服器。','サーバーに未接続です。','서버에 연결되지 않았습니다.'],
  execution_failed:['Failed:','操作失败：','操作失敗：','操作失敗：','작업 실패:'],
  unconfirmed:['Check the site before retrying.','结果未确认，请先复查现场。','結果未確認，請先檢查現場。','再試行の前に現場を確認してください。','재시도 전 현장을 확인하세요.'],
  version:['Check Java versions, block states, items and commands.','检查版本、方块状态、物品和命令。','檢查版本、方塊狀態、物品和指令。','バージョン・ブロック・アイテム・コマンドを確認します。','버전, 블록, 아이템과 명령어를 확인합니다.'],
  preview:['Static vanilla check only; does not confirm permissions or plugins.','仅做原版静态预检，不确认权限或插件。','只做原版靜態檢查，不確認權限或外掛。','バニラの静的確認のみ。権限やプラグインは未確認です。','기본 게임 정적 검사로, 권한이나 플러그인은 확인하지 않습니다.'],
  unknown:['Specify a target version. For Via, set --backend-version.','请指定目标版本，Via 请设置 --backend-version。','請指定目標版本，Via 請設定 --backend-version。','対象バージョンを指定してください。Via は --backend-version が必要です。','대상 버전을 지정하세요. Via는 --backend-version이 필요합니다.'],
  choose:['Choose a blueprint. No automatic downloads or construction.','请选择蓝图，不会自动下载或施工。','請選擇藍圖，不會自動下載或施工。','設計図を選択してください。自動ダウンロードや施工は行いません。','설계도를 선택하세요. 자동 다운로드나 건설은 하지 않습니다.'],
  split:['External build: split before import. Check its license and blocks.','外部大图需先分区，导入前核对许可和方块。','外部大型藍圖需先分區，匯入前核對授權與方塊。','外部作品は分割が必要です。利用条件とブロックを確認してください。','외부 작품은 분할이 필요합니다. 이용 조건과 블록을 확인하세요.'],
  suggest:['Try a house, tower, castle or bridge.','可试试住宅、塔、城堡或桥。','可試試住宅、塔、城堡或橋。','住宅、塔、城、橋などを指定してください。','주택, 탑, 성 또는 다리를 입력하세요.'],
  capability:['Connection and available tools','连接与可用工具','連線與可用工具','接続と利用可能なツール','연결 및 사용 가능한 도구'],
  plan:['Preview construction and materials','预览施工和材料','預覽施工和材料','施工と資材のプレビュー','건설 및 자재 미리 보기'],
  confirm:['Confirm a reviewed batch','确认已预览的批次','確認已預覽的批次','確認済みの施工を開始','검토한 작업 확인'],
  house:['House','住宅','住宅','住宅','주택'],castle:['Castle walls','城堡外墙','城堡外牆','城壁','성벽'],
  tower:['Watchtower','瞭望塔','瞭望塔','見張り塔','망루'],bridge:['Footbridge','步行桥','步行橋','歩道橋','보행교'],
  store:['Warehouse','仓库','倉庫','倉庫','창고'],library:['Library','书房','書房','書斎','서재'],
  rail:['Station','车站','車站','駅','기차역'],hall:['Hall','大厅','大廳','ホール','회관'],
  ship:['Sailboat','帆船','帆船','帆船','범선'],redstone:['Redstone','红石','紅石','レッドストーン','레드스톤']
} satisfies Record<string,Row>;
export type Label=keyof typeof rows;
export function phrase(lang:Language,key:Label){return rows[key][languages.indexOf(lang)];}
export function errorHint(lang:Language,code:unknown){
  return phrase(lang,typeof code==='string'&&Object.hasOwn(rows,code)?code as Label:'execution_failed');
}
export function toolLabel(lang:Language,name:string){
  const map:Record<string,Label>={'check-version':'version','get-capabilities':'capability','recommend-blueprints':'choose',
    'review-fabrication':'plan','plan-build':'plan','execute-fabrication':'confirm','execute-build':'confirm','design-redstone':'redstone'};
  return Object.hasOwn(map,name)?phrase(lang,map[name]):'';
}
export function choiceName(lang:Language,kind:string,name:string){
  if(lang==='zh-CN')return name;
  const label=Object.hasOwn(rows,kind)?phrase(lang,kind as Label):kind;
  const variant=name.replace(/^圆石.*/,'cobblestone').replace(/^石质.*/,'stone').replace(/^橡木.*/,'oak_planks').replace(' 层 ','× ');
  return label+' · '+variant;
}
