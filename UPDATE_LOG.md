📢 Angela 系統公告
Angela 系統更新
Angela System Update
@Angela Update News
本次更新涵蓋卡池系統、AI 聊天、翻譯系統，以及全新聖誕信件活動。

This update covers the gacha pool system, AI chat, translation, and a brand-new Christmas letter event.

---

聖誕信件統計修正與開信紀錄

修正統計頁「今日開信」判斷錯誤的問題（明明開過卻顯示還沒開）— 原因是開信紀錄跟判斷「今天」用了不同時區，現在統一用台北時間。

活動介面新增「📧 我開過的信」按鈕 — 可以回顧自己開過的每一封信的內容（分頁顯示，每頁 5 封，作者仍維持匿名）。

Christmas Letter Stats Fix & Letter Archive

Fixed the "Opened today?" stat showing "not yet" even after opening a letter — the open record and the "today" check used different timezones; both now use Taipei time.

Added a "📧 Letters I Opened" button to the event menu — revisit the content of every letter you have opened (paginated, 5 per page, authors stay anonymous).

---

卡池系統與賽季分類

新增 season 變數，每個人格現在都標記所屬賽季（0 = 常駐），之後新賽季可以直接用數字歸類，不再全部混在一起。

第十次瓦夜（楔事務所）與第八賽季（高級訂製服）分成兩個獨立卡池，不再共用同一個池子。

第八賽季補齊高級訂製服全系列人格：緋紅之神辛克萊、漆黑 B2F 紡巢格里高爾、紅櫻精品店以實瑪利、漆黑鞋履館良秀、修改店羅佳、漆黑品牌經理唐吉訶德等全部加入機率提升名單。

新增「高級訂製服::漆黑 B3F 烘乾室」李箱（第八賽季），並加入高級訂製服卡池機率提升名單。

兩個賽季卡池（高級訂製服、惜春活動 BokGak）的說明文字改為中英雙語，英文玩家也能看懂卡池內容。

Gacha Pools & Season Tagging

Added a season variable to mark every Identity with its season number (0 = standard pool), making future season grouping much easier.

Added [Haute Couture::Le Noir B3F Drying Room] Yi Sang (Season 8) and put him on the Haute Couture banner's rate-up list.

Both season banners (Haute Couture and BokGak event) now have bilingual Chinese/English descriptions, so English-speaking players can read the banner details too.

---

Christmas Letter Event (New)

New /event command (currently: Christmas letters).

Walpurgisnacht X (Wedge Office) and Season 8 (Haute Couture) are now two separate banners instead of sharing one.

Season 8 Haute Couture identities are now complete: The Crimson God of Le Rouge Sinclair, Le Noir B2F Skein Nest Gregor, Boutique du Rouge Ishmael, Le Noir Footwear Hall Ryoshu, Alteration Shop Rodion, Le Noir Brand Manager Don Quixote, all added to the rate-up list.

---

聖誕信件活動（全新）

新增 /event 指令（目前活動：聖誕信件）。

寫一封匿名信放進聖誕襪，12 月 25 日開始每天可以打開一封別人寫的信，同一個人寫的信不會重複收到。打開信有機會獲得 Starcoins 小禮物。

整個活動強調匿名 — 不會顯示誰寫的，也不會透露收信人是誰。

Christmas Letter Event (New)

New /event command (currently: Christmas letters).

Write an anonymous letter, then starting December 25th open one letter per day written by someone else. You will never receive a duplicate from the same person. Opening a letter may reward Starcoins.

The entire event is fully anonymous — no sender info, no receiver info.

---

活動指令與介面更新

/event 現在只有伺服器管理員可以使用，一般成員無法開啟活動介面。

新增 /event 信件歷史選項 — 只有管理員看得到每封信的作者是誰。平常大家看到的仍是匿名，但如果真的出事，管理員可以追溯是誰寫的。

聖誕信件活動的整個介面（說明、按鈕、寫信視窗、開信、統計）全部改成中英雙語。

所有斜線指令的簡介與選項說明改為英文（含活動選單的雙語選項），指令選單對英文玩家友善多了。

Event Command & Interface Updates

/event is now restricted to server administrators; regular members cannot open the event menu.

New /event Letter History option — only admins can see who wrote each letter. Everyone else still sees fully anonymous letters, but admins can trace authorship if something goes wrong.

The entire Christmas letter interface (info, buttons, write modal, opening, stats) is now bilingual Chinese/English.

All slash command descriptions and option help texts are now in English (with bilingual menu options), making the command list friendly to English-speaking players.

---

Angela 隨機狀態輪播

Angela 的 Discord 狀態改為隨機輪播台詞：日常對話 35%、伺服器互動 30%、冷淡幽默 20%、圖書館 10%、特殊台詞 5%。

每 10 分鐘更換一次，不會連續出現相同台詞；特殊台詞出現後下一次回到普通台詞；深夜稍微偏向安靜類台詞。

Angela Random Status Rotation

Angela's Discord status now rotates through random lines: Daily 35%, Server Life 30%, Dry Humor 20%, Library 10%, Rare Lines 5%.

The status refreshes every 10 minutes, never repeats the same line twice in a row, returns to normal lines after a rare one, and slightly favors quiet lines late at night.

---

AI 聊天修正

移除博士、小安、光鑽三個人格，現在只剩下 Angela 和安潔菈（傲嬌）兩種。

修正傲嬌人格的「被糾正就立刻投降」毛病 — 現在會先確認事實再決定要不要改口，不會只回「對啦你說得對」然後敷衍帶過。

降低單次回覆的 token 上限（2048 → 700），減少 API 消耗；同時要求回覆控制在 3～4 句，避免長篇大論。

個人長期事實抽取現在只在訊息真的包含個人資訊時才會觸發，減少不必要的 API 呼叫。

縮減群聊共用歷史（14 → 10 則）與個人記憶（8 → 6 則），降低每次請求的上下文長度。

AI Chat Fixes

Removed the Doctor, Xiaoen, and Diamond personas — only Angela and the tsundere persona remain.

Fixed the tsundere persona's "instantly agrees when corrected" behavior — it now verifies facts before deciding whether to change its answer, instead of just saying "you're right" and brushing it off.

Lowered the per-reply token cap (2048 → 700) to reduce API usage; replies are also asked to stay within 3–4 sentences.

Long-term fact extraction now only triggers when the message actually contains personal info, reducing unnecessary API calls.

Reduced shared channel history (14 → 10 messages) and personal memory (8 → 6 messages) to cut context length per request.

---

翻譯系統改進

新增回復訊息翻譯 — 回復某則訊息時，翻譯頻道會同時顯示被回復那則的內容與翻譯，讓上下文一目瞭然。

加入多項防炸機制：單則訊息上限 1500 字、附件最多 3 個、每分鐘最多處理 30 則訊息，避免有人洗版打爆翻譯服務。

Translation System Improvements

Added reply-message translation — when replying to a message, the translation channel now shows the replied-to message content alongside its translation for context.

Added several anti-abuse guards: 1500-character per-message limit, max 3 attachments, and a 30-messages-per-minute processing cap to prevent flooding the translation service.

---

其他

修正惜春活動目前沒有對應的程式碼，等確認活動內容後會補上。

Miscellaneous

The "Cherish Spring" event currently has no corresponding code and will be added once the event details are confirmed.
