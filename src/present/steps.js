// 每一步：框哪個區塊（target 是 CSS 選擇器；陣列表示依序找第一個存在的）、浮出的說明（title、points），
// 以及講者的講稿（notes，按 N 顯示）。時間照 5 分鐘流程表。
export const STEPS = [
  {
    id: 'opening',
    kind: 'opening',
    time: '0:00–0:20',
    speaker: '播放',
    notes: '（動畫播放，不需講話。動畫結束自動淡入平台首頁。）',
  },
  {
    id: 'intro',
    kind: 'callout',
    time: '0:20–0:45',
    speaker: '講者 1',
    target: '.field-overview',
    title: '他為什麼會收到通知？',
    points: [
      '農田數據分散，異常常常太晚才發現',
      'Client A：土壤探針、氣象站；Client B：雨量計、灌溉設備',
      'Server：驗證上報、保存、判斷警示，人在遠端也收得到',
    ],
    notes:
      '剛剛那位農夫人不在田裡，手機卻知道土壤太乾。這就是我們的智慧農田平台。田裡有兩個 Client：A 負責土壤和氣象，B 負責雨量和灌溉，每秒把讀數上報給 Server。Server 驗證、保存，判斷有沒有越過門檻，再把警示推到農夫手機。現在畫面上就是正在運作的平台，四台設備都在線。',
  },
  {
    id: 'layers',
    kind: 'diagram',
    time: '0:45–1:40',
    speaker: '講者 2',
    target: '#device-soil-01 .device-meta',
    title: '一筆上報怎麼走過五層',
    // 子步驟：0 總覽與封包移動，1–5 逐層，6 對照台下投票
    sub: 7,
    notes: [
      '我們用現在收到的一筆資料來看：土壤探針的這次上報。（點「最後接收」）',
      '應用層：這是我們自己定的協定，一行 UTF-8 JSON，最後一個換行。action 是 REPORT_DATA，request_id 讓回覆能對上這一筆。',
      '傳輸層：用 TCP，目的連接埠 5050，來源埠由作業系統分配。連線建立一次就一直用，TCP 透過確認與重傳，讓資料依序交付。',
      '網路層：IP 封包，從 Client EC2 的私有 IP 送到 Server EC2 的私有 IP，在同一個 VPC 裡路由；Security Group 只讓 Client 連 5050。',
      '資料連結層：包成乙太網路訊框，用 MAC 位址送到下一個節點，這段由 AWS 的虛擬網路處理。',
      '實體層：最後變成資料中心裡光纖和網路線上的訊號。',
      '等一下大家用手機投票，走的是 HTTP，同樣跑在 TCP 上，只是應用層協定和連接埠不同，經過 Wi-Fi 和網際網路進來。右下角的 QR Code 現在就可以先掃。',
    ],
  },
  {
    id: 'tcp',
    kind: 'callout',
    time: '1:40–2:55',
    speaker: '講者 3',
    target: '.flow-nav',
    title: '核心：傳輸層 TCP Socket',
    live: 'report',
    points: [
      '為什麼用 TCP：警示不能掉、順序不能亂，延遲一秒可以接受',
      'TCP 是位元組串流：讀到換行才算一筆，處理分段與多筆黏在一起',
      '每筆最大 16 KB，超過就回錯誤並關閉連線',
      'request_id 讓 Server 的回覆對上 Client 的那一筆',
      '在線判定：Demo 模式 20 秒沒有有效上報就標示離線；斷線後 3 秒重連',
    ],
    notes:
      '我們最著重的是傳輸層。選 TCP，因為警示資料不能掉也不能亂序，而延遲一秒對農田沒影響。TCP 是位元組串流，不保證一次 recv 就是一筆完整訊息，所以我們用換行當訊息邊界：Server 用 readuntil 讀到換行才解析，訊息被切開或兩筆黏在一起都能正確處理；超過 16 KB 直接回錯誤並關閉連線。每筆都有 request_id，Server 回覆帶同一個 id，畫面右邊就是剛剛真正收到的一筆和它的回覆。遇到的問題是 Client B 斷線時要讓畫面看得出來：我們用 20 秒沒有有效上報就判定離線，Client 每 3 秒重連，回來後離線警示自動解除。',
  },
  {
    id: 'vote',
    kind: 'vote',
    time: '2:55–3:40',
    speaker: '講者 4 操作、講者 1 主持',
    // 線上首頁的情境控制是右下角固定的按鈕；舊版是一整塊面板。
    target: ['.scenario-dock', '.scenario-control'],
    title: '換你決定天氣',
    notes:
      '現在換大家：掃 QR Code，選下大雨或大乾旱，然後一直點！點擊會分批變成 HTTP 請求從台下飛進我們的平台。（按 S 開始 30 秒）……時間到！',
  },
  {
    id: 'react',
    kind: 'callout',
    time: '3:40–4:35',
    speaker: '講者 4 操作、講者 3 解說',
    // 有警示時才會出現 .alerts，沒有就框設備卡片。
    target: ['.alerts', 'section[aria-label="設備"]'],
    title: '平台怎麼反應',
    live: 'events',
    points: [
      '投票結果變成情境指令，Client A／B 改產生新讀數',
      '新讀數照樣經 TCP 5050 上報，Server 驗證後判斷門檻',
      '越過門檻就出現警示，並推播到農夫手機',
    ],
    notes:
      '贏的一邊變成情境指令。Client A 和 B 跟著改讀數，還是一樣經 TCP 5050 上報，右邊一行一行就是 Server 收到的上報和回覆。乾旱大約 9 秒、下雨大約 5 秒就會越過門檻，警示出現，接著（拿起手機）農夫的手機就震動了。',
  },
  {
    id: 'improve',
    kind: 'callout',
    time: '4:35–4:50',
    speaker: '講者 1',
    target: ['.history-panel', '.trends'],
    title: '相較第一次作業的改進',
    points: [
      '接上氣象署即時觀測',
      '可切換展示情境',
      'PostgreSQL 保存七天歷史',
      '台下投票改天氣、即時推播警示',
    ],
    notes:
      '第一次作業只有記憶體裡的固定模擬讀數；現在接上氣象署即時觀測、可切換情境、用 PostgreSQL 保存七天歷史，還能讓台下投票改天氣、即時推播警示。',
  },
  {
    id: 'close',
    kind: 'closing',
    time: '4:50–5:00',
    speaker: '講者 1',
    title: '剛剛那則通知，就是你們按出來的。',
    notes: '剛剛那則通知，就是你們按出來的。謝謝大家。',
  },
];
