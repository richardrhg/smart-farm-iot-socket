"""Ask for a Telegram bot token, find the chat and send a test message.

Run through `infra/farm.sh telegram`. Prompts use the terminal; stdout carries only the JSON that
farm.sh stores in SSM. The token is never echoed, logged or passed on a command line.
"""
import getpass
import json
import re
import sys
import urllib.error
import urllib.request

TOKEN = re.compile(r'\d{5,20}:[A-Za-z0-9_-]{30,}')


def say(text):
    print(text, file=sys.stderr)


def call(token, method, **params):
    request = urllib.request.Request(f'https://api.telegram.org/bot{token}/{method}',
                                     json.dumps(params).encode(), {'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            return json.load(response)['result']
    except urllib.error.HTTPError as exc:
        hint = {401: 'token 不正確，請到 @BotFather 重新確認',
                403: '機器人被踢出或封鎖，請重新加入後再試',
                409: '這個機器人設了 webhook 或正被其他程式使用'}.get(exc.code, '請稍後再試')
        sys.exit(f'Telegram 回應 {exc.code}：{hint}')
    except (urllib.error.URLError, TimeoutError):
        sys.exit('連不上 Telegram，請檢查網路')


def find_chats(updates):
    """Chats that messaged or added the bot, most recent first."""
    chats, gone = {}, set()
    for update in updates:
        for key in ('message', 'my_chat_member', 'channel_post'):
            body = update.get(key)
            if not body:
                continue
            chat = body['chat']
            if body.get('migrate_to_chat_id'):
                gone.add(chat['id'])  # the group became a supergroup with a new id
            status = body.get('new_chat_member', {}).get('status')
            if key == 'my_chat_member' and status in ('left', 'kicked'):
                chats.pop(chat['id'], None)
                continue
            chats.pop(chat['id'], None)
            chats[chat['id']] = chat.get('title') or chat.get('first_name') or str(chat['id'])
    return [(i, name) for i, name in reversed(chats.items()) if i not in gone]


def choose(chats, ask):
    for number, (chat_id, name) in enumerate(chats, 1):
        say(f'  {number}. {name}（{"群組" if chat_id < 0 else "私訊"}）')
    while True:
        answer = ask('要發到哪一個？輸入編號：').strip()
        if answer.isdigit() and 1 <= int(answer) <= len(chats):
            return chats[int(answer) - 1]


def ask_terminal(prompt):
    sys.stderr.write(prompt)
    sys.stderr.flush()
    line = sys.stdin.readline()
    if not line:
        sys.exit('已取消')
    return line


def main():
    token = getpass.getpass('貼上 Telegram bot token（畫面不會顯示），按 Enter：').strip()
    if not TOKEN.fullmatch(token):
        sys.exit('格式不像 bot token（應該是 數字:英數字）')
    bot = call(token, 'getMe')['username']
    say(f'機器人：@{bot}')
    # In groups Telegram only guarantees delivery of commands addressed to the bot by name.
    while not (chats := find_chats(call(token, 'getUpdates'))):
        say(f'還找不到聊天室。請把機器人加進群組，在群組傳 /start@{bot}\n'
            f'（只發給自己：打開 https://t.me/{bot} 按「開始」）')
        ask_terminal('傳完後按 Enter 再找一次（Ctrl+C 取消）：')
    chat_id, name = choose(chats, ask_terminal)
    call(token, 'sendMessage', chat_id=chat_id, text='✅ 智慧農田告警已接上，之後的警示會發到這裡。')
    say(f'測試訊息已發到「{name}」')
    print(json.dumps({'token': token, 'chat_id': chat_id}))


if __name__ == '__main__':
    main()
