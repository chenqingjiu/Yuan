#!/usr/bin/env python3
"""SullyOS 主动消息 2.0 中转服务。

一个进程干两件事：
1. 在 127.0.0.1 上收 Caddy 转来的 `/t/<令牌>/<worker 域名>/<接口>`，核对令牌、路径白名单、频率和每日流量，
   再固定连 Cloudflare 的 IP 转给用户自己的 Worker，顺手按账号按天记上下行字节数。
   `/t/<令牌>/_proxy/<接口>` 转给官方主代理（点单、小红书、网易云、搜索与笔记），频率和流量另算。
2. 以 Sully Connect 机器人的身份连 Discord gateway，处理 /中转令牌 等几条全局命令。
   同一个机器人还有别的进程在处理群命令（/判断有误），这里只认自己的命令，别的一律不回。

不记录请求内容、路径、目标 Worker、来源 IP 和时间点；设计与取舍见 docs/amsg2-relay.md。
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import random
import re
import secrets
import socket
import sqlite3
import time
from datetime import date, datetime, timedelta, timezone

import aiohttp
from aiohttp import web
from aiohttp.abc import AbstractResolver
from yarl import URL

log = logging.getLogger("amsg-relay")

# 2.0 的接口路径白名单。utils/amsgRelay.test.ts 会按 `PATH_ALLOWLIST = re.compile(r"...")` 这一行原样提取，
# 拿客户端 SDK、activeMsgClient.ts、worker 路由里实际用到的路径逐个对照；格式别改成多行。
PATH_ALLOWLIST = re.compile(r"^/(?:cloud-data/[A-Za-z0-9/_.:-]+|init-tenant|get-user-key|schedule-message|messages|message|update-message|cancel-message|capabilities|client-state|client-state/namespaces|client-state/presence|llm-credentials|outbox|outbox/ack|push-subscription|vapid-public-key|config-check|debug|self-update|self-update/check|cron-trigger|tick-report|instant-chat|test-push)/?$")

TOKEN_PATH = re.compile(r"^/t/([A-Za-z0-9_-]{20,64})/(.*)$")
# 只收域名，不收 IP 字面量（顶级域必须是字母）
HOST_RE = re.compile(r"^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")
ALLOWED_METHODS = {"GET", "POST", "PUT", "DELETE", "OPTIONS"}
# 只放行官方渠道发来的请求：浏览器自己填的 Origin 页面脚本改不了，二改版本部署在别的网址就过不来。
# 名单对应 utils/deploymentSource.ts 的 OFFICIAL_HOSTS（utils/amsgRelay.test.ts 对照两边）；
# https://localhost 是官方 APK（Capacitor，androidScheme=https）的来源，本地开发服务器带端口，进不来；
# capacitor://localhost 是 iOS 安装包的来源。重签的安装包来源相同，靠客户端核对签名挡。
ALLOWED_ORIGINS = {"https://qegj567-cloud.github.io", "https://sully-os-nu.vercel.app", "https://friedsully.com",
                   "https://localhost", "capacitor://localhost"}

# 实测能按 SNI 转发任意 CF 托管域名的公共 IP。不在 CF 上的域名连上来会在握手阶段失败，
# 所以中转只到得了 Cloudflare，不会变成通往任意网站的开放代理。
CF_IPS = ["104.16.0.1", "104.17.0.1", "104.18.0.1", "104.19.0.1", "104.20.0.1", "104.21.0.1"]

# 一键部署专用上游：目标地址和路径范围全部写死在服务端，调用方不能指定任意主机。
CF_API_BASE = "https://api.cloudflare.com/client/v4"
CF_ALLOWED_PREFIXES = ("/accounts", "/memberships", "/user/tokens/verify")
CF_ALLOWED_METHODS = {"GET", "POST", "PUT", "PATCH", "DELETE"}
DEPLOY_RAW_BASE = "https://raw.githubusercontent.com/Tosd0/sullyos-workers"
DEPLOY_BRANCHES = {"stable": "main", "canary": "canary"}
DEPLOY_FILES = {
    "worker.bundle.js": ("application/javascript; charset=utf-8", 100 * 1024, 8 * 1024 * 1024),
    "wrangler.toml": ("text/plain; charset=utf-8", 1, 64 * 1024),
}
DEPLOY_CACHE_TTL = 120.0

# 其他联网功能：上游写死成官方主代理，只放行小请求的接口。语音、图片、备份、作曲这些大流量的不在名单里。
# utils/proxyRelay.test.ts 按 `PROXY_PATH_ALLOWLIST = re.compile(r"...")` 这一行原样提取来对照，格式别改成多行。
PROXY_HOST = "proxy.friedsully.com"
PROXY_PATH_ALLOWLIST = re.compile(r"^/(?:mcp/(?:mcd|luckin)|api/[a-z-]+|netease/[a-z_/]+|search|news|expand-url|fetch-webpage|notion/[A-Za-z0-9/_-]+|feishu/[A-Za-z0-9/_-]+)$")
PROXY_MAX_BODY = 1024 * 1024
PROXY_DAILY_BYTES_CAP = 200 * 1024 ** 2       # 每个账号每天上下行合计，和主动消息的额度分开
# 所有人每天合计。机器的月流量是进出都算，1 字节要占 2 字节；3 GB 一天约占每月 180 GB，给主动消息留足余量。
# 到了上限客户端会自动改回直连。
PROXY_TOTAL_DAILY_BYTES_CAP = 3 * 1024 ** 3
# 应用内送审：只收小的 JSON，包和截图由应用直传审核 Worker。iOS 包没有送审入口，不放行它的来源
APPS_BLOCKED_ORIGINS = {"capacitor://localhost"}
APPS_MAX_BODY = 64 * 1024
APPS_SUBMIT_BURST, APPS_SUBMIT_PER_SEC = 12, 1 / 300  # 提交送审、换图、改简介合计：连着 12 次，之后每 5 分钟 1 次
APPS_MEMBER_TTL = 600.0   # 核对过社区成员身份的，多久之内不再问 Discord
# 应用里用 Discord 登录换来的送审凭证，由审核 Worker 签发；按前缀和长度与中转令牌（43 个字符）分开
APPS_CREDENTIAL = re.compile(r"aps_[A-Za-z0-9_-]{43}")
CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-CF-Method, X-Client-Token, X-User-Id",
    "Access-Control-Expose-Headers": "X-Amsg-Relay-Error, Retry-After, Content-Type",
    "Access-Control-Max-Age": "86400",
}

DISCORD_DNS_TTL = 6 * 3600
TOKEN_IDLE_DAYS = 30
USAGE_KEEP_DAYS = 90
RATE_BURST = 120          # 每个账号的令牌桶容量（次）
RATE_PER_SEC = 2.0        # 每秒回填
DAILY_BYTES_CAP = 1024 ** 3  # 每个账号每天上下行合计
MAX_BODY = 10 * 1024 * 1024
# 按北京时间切日：用户几乎都在 UTC+8，「今天用了多少」要和他们的日历对得上
DAY_TZ = timezone(timedelta(hours=8))

# 不往 Worker 带的头：逐跳头，以及任何可能带出用户 IP 的头
DROP_REQUEST_HEADERS = {
    "host", "connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer",
    "transfer-encoding", "upgrade", "content-length", "x-forwarded-for", "x-forwarded-proto",
    "x-forwarded-host", "x-forwarded-port", "x-real-ip", "forwarded", "via", "cf-connecting-ip",
    "true-client-ip",
}
DROP_RESPONSE_HEADERS = {"connection", "keep-alive", "transfer-encoding", "upgrade", "trailer"}

API = "https://discord.com/api/v10"
GATEWAY = "wss://gateway.discord.gg/?v=10&encoding=json"
DISCORD_EPOCH_MS = 1420070400000  # Discord 的 ID 里，时间从 2015 年起算
USER_AGENT = "DiscordBot (https://sullyos.invalid, 1.0)"
FATAL_GATEWAY_CLOSE = {4004, 4010, 4011, 4012, 4013, 4014}

_GUILD_ONLY = {"type": 1, "contexts": [0], "integration_types": [0]}
# 管理命令对所有人可见（default_member_permissions 留空），由 handle_command 按「中转管理」身份组放行：
# 维护者不是服务器管理员，按 Discord 权限隐藏的话维护者自己就看不到
_ADMIN = {**_GUILD_ONLY, "default_member_permissions": None}
COMMANDS = [
    {**_GUILD_ONLY, "name": "中转令牌", "description": "领取或重置主动消息 2.0 的中转令牌（旧令牌立即作废）"},
    {**_GUILD_ONLY, "name": "中转流量", "description": "查看自己近期的中转流量用量"},
    {**_ADMIN, "name": "中转吊销", "description": "（管理员）吊销指定用户的中转令牌", "options": [
         {"type": 6, "name": "用户", "description": "要吊销的用户", "required": True},
         {"type": 5, "name": "禁止重新领取", "description": "开启后该用户不可再领取令牌", "required": False},
     ]},
    {**_ADMIN, "name": "中转解封", "description": "（管理员）允许被禁止的用户重新领取中转令牌", "options": [
         {"type": 6, "name": "用户", "description": "要解封的用户", "required": True},
     ]},
    {**_ADMIN, "name": "中转统计", "description": "（管理员）查看中转的使用人数和总流量"},
    {**_ADMIN, "name": "中转面板", "description": "（管理员）在当前频道发送带「领取 / 重置令牌」「查看流量」按钮的消息"},
]
COMMAND_NAMES = {c["name"] for c in COMMANDS}
# 面板按钮的 custom_id → 等同的命令。点按钮不需要频道的「使用应用命令」权限
BUTTON_ACTIONS = {"amsg_relay:token": "中转令牌", "amsg_relay:usage": "中转流量"}
PANEL_MESSAGE = {
    "content": "**主动消息 2.0 · 中转令牌**\n"
               "点击下方按钮领取令牌或查看流量，回复仅你自己可见。再次领取即为重置，旧令牌立即作废。",
    "components": [{"type": 1, "components": [
        {"type": 2, "style": 1, "label": "领取 / 重置令牌", "custom_id": "amsg_relay:token"},
        {"type": 2, "style": 2, "label": "查看流量", "custom_id": "amsg_relay:usage"},
    ]}],
}


def today() -> date:
    return datetime.now(DAY_TZ).date()


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def format_bytes(n: int) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024
    return f"{n:.1f} GB"


class PinnedCloudflareResolver(AbstractResolver):
    """不管目标是哪个域名，都解析成 CF 公共 IP。打乱顺序后全部交给 aiohttp，连不上会自动试下一个。"""

    def __init__(self, ips: list[str]):
        self.ips = ips

    async def resolve(self, host, port=0, family=socket.AF_INET):
        ips = self.ips[:]
        random.shuffle(ips)
        return [{"hostname": host, "host": ip, "port": port, "family": socket.AF_INET, "proto": 0,
                 "flags": socket.AI_NUMERICHOST} for ip in ips]

    async def close(self):
        pass


@web.middleware
async def close_if_body_unread(req: web.Request, handler) -> web.StreamResponse:
    """没读完请求体就拒绝的，回完关掉这条连接：aiohttp 攒满缓冲后停在「暂停接收」，不会自己恢复，
    Caddy 复用这条连接时，别人的下一个请求会一直卡住。"""
    resp = await handler(req)
    if req.can_read_body and not resp.prepared:
        resp.force_close()
    return resp


class Relay:
    def __init__(self, db_path: str, *, guild_id: str, verified_role_ids: str, admin_role_id: str,
                 bot_token: str = "",
                 upstream_scheme: str = "https", upstream_resolver: AbstractResolver | None = None,
                 cf_api_base: str = CF_API_BASE, deploy_raw_base: str = DEPLOY_RAW_BASE):
        self.guild_id = guild_id
        # 逗号分隔，有其中任意一个身份组就能领令牌
        self.verified_role_ids = {r.strip() for r in verified_role_ids.split(",") if r.strip()}
        self.admin_role_id = admin_role_id
        self.bot_token = bot_token
        self.upstream_scheme = upstream_scheme
        self._upstream_resolver = upstream_resolver
        self.cf_api_base = cf_api_base.rstrip("/")
        self.deploy_raw_base = deploy_raw_base.rstrip("/")
        self.deploy_cache: dict[tuple[str, str], tuple[float, bytes]] = {}
        self.buckets: dict[str, tuple[float, float]] = {}
        self.checking: set[str] = set()
        self.db = sqlite3.connect(db_path, isolation_level=None)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS tokens(
                user_id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL,
                issued_day TEXT NOT NULL, last_used_day TEXT NOT NULL, checked_day TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS usage(
                user_id TEXT NOT NULL, day TEXT NOT NULL, up INTEGER NOT NULL, down INTEGER NOT NULL,
                requests INTEGER NOT NULL, PRIMARY KEY(user_id, day));
            CREATE TABLE IF NOT EXISTS banned(user_id TEXT PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS proxy_usage(
                user_id TEXT NOT NULL, day TEXT NOT NULL, up INTEGER NOT NULL, down INTEGER NOT NULL,
                requests INTEGER NOT NULL, PRIMARY KEY(user_id, day));
        """)
        # 当天其他联网功能的总流量，放内存里免得每个请求都扫表；重启时从表里接着算
        self.proxy_day = today().isoformat()
        self.proxy_bytes = self.db.execute(
            "SELECT COALESCE(SUM(up+down),0) FROM proxy_usage WHERE day=?", (self.proxy_day,)).fetchone()[0]
        self.upstream: aiohttp.ClientSession | None = None
        self.proxy: aiohttp.ClientSession | None = None
        self.discord: aiohttp.ClientSession | None = None
        self.direct: aiohttp.ClientSession | None = None

    async def start(self):
        connector = aiohttp.TCPConnector(resolver=self._upstream_resolver or PinnedCloudflareResolver(CF_IPS),
                                         use_dns_cache=False, limit=200)
        # 原样转发字节：不解压 Worker 的响应，Content-Encoding 和长度都保持一致
        self.upstream = aiohttp.ClientSession(
            connector=connector, auto_decompress=False, trust_env=False, cookie_jar=aiohttp.DummyCookieJar(),
            timeout=aiohttp.ClientTimeout(total=None, connect=10, sock_read=300))
        # 其他联网功能单独一个小连接池：抓网页这类慢请求占满了，也挤不到主动消息。
        # 所有人打的是同一个域名，必须关掉 cookie 罐，否则上游给一个人下发的 cookie 会带到别人的请求里
        trace = aiohttp.TraceConfig()

        async def mark_sent(_session, ctx, _params):
            ctx.trace_request_ctx["sent"] = True
        trace.on_request_headers_sent.append(mark_sent)
        self.proxy = aiohttp.ClientSession(
            connector=aiohttp.TCPConnector(resolver=self._upstream_resolver or PinnedCloudflareResolver(CF_IPS),
                                           use_dns_cache=False, limit=60),
            auto_decompress=False, trust_env=False, cookie_jar=aiohttp.DummyCookieJar(), trace_configs=[trace],
            timeout=aiohttp.ClientTimeout(total=90, connect=10))
        # 机器人回复要在 3 秒内送到 Discord。dmit 去 1.1.1.1 的 DNS 会阵发性丢包，每次现查就可能
        # 在这一步超时，所以 discord.com 的地址缓存 6 小时（默认只缓存 10 秒）
        self.discord = aiohttp.ClientSession(
            connector=aiohttp.TCPConnector(ttl_dns_cache=DISCORD_DNS_TTL),
            headers={"User-Agent": USER_AGENT}, timeout=aiohttp.ClientTimeout(total=20))
        # 一键部署专用连接池：走正常 DNS 连写死的 api.cloudflare.com 和 raw.githubusercontent.com
        self.direct = aiohttp.ClientSession(
            connector=aiohttp.TCPConnector(ttl_dns_cache=300, limit=50),
            auto_decompress=True, trust_env=False,
            timeout=aiohttp.ClientTimeout(total=60, connect=10))

    async def close(self):
        for s in (self.upstream, self.proxy, self.discord, self.direct):
            if s:
                await s.close()
        self.db.close()

    # ---------- 令牌与流量 ----------

    def issue_token(self, user_id: str) -> str:
        token = secrets.token_urlsafe(32)
        d = today().isoformat()
        self.db.execute(
            "INSERT INTO tokens(user_id, token_hash, issued_day, last_used_day, checked_day) VALUES(?,?,?,?,?) "
            "ON CONFLICT(user_id) DO UPDATE SET token_hash=excluded.token_hash, issued_day=excluded.issued_day, "
            "last_used_day=excluded.last_used_day, checked_day=excluded.checked_day",
            (user_id, hash_token(token), d, d, d))
        return token

    def revoke(self, user_id: str) -> bool:
        return self.db.execute("DELETE FROM tokens WHERE user_id=?", (user_id,)).rowcount > 0

    def is_banned(self, user_id: str) -> bool:
        return self.db.execute("SELECT 1 FROM banned WHERE user_id=?", (user_id,)).fetchone() is not None

    def authenticate(self, token: str) -> tuple[str, str] | None:
        """返回 (user_id, checked_day)；令牌不存在或闲置超期返回 None（超期的顺手删掉）。"""
        row = self.db.execute("SELECT user_id, last_used_day, checked_day FROM tokens WHERE token_hash=?",
                              (hash_token(token),)).fetchone()
        if not row:
            return None
        user_id, last_used, checked = row
        t = today()
        if date.fromisoformat(last_used) < t - timedelta(days=TOKEN_IDLE_DAYS):
            self.revoke(user_id)
            return None
        if last_used != t.isoformat():
            self.db.execute("UPDATE tokens SET last_used_day=? WHERE user_id=?", (t.isoformat(), user_id))
        return user_id, checked

    def take_rate(self, user_id: str, burst: float | None = None, per_sec: float | None = None) -> float:
        """令牌桶。放行返回 0，否则返回要等的秒数。"""
        burst, per_sec = burst or RATE_BURST, per_sec or RATE_PER_SEC
        now = time.monotonic()
        level, at = self.buckets.get(user_id, (burst, now))
        level = min(burst, level + (now - at) * per_sec)
        if level < 1:
            self.buckets[user_id] = (level, now)
            return (1 - level) / per_sec
        self.buckets[user_id] = (level - 1, now)
        return 0

    # table 只传源码里写死的 usage（主动消息）或 proxy_usage（其他联网功能）
    def record_usage(self, user_id: str, up: int, down: int, table: str = "usage"):
        self.db.execute(
            f"INSERT INTO {table}(user_id, day, up, down, requests) VALUES(?,?,?,?,1) "
            "ON CONFLICT(user_id, day) DO UPDATE SET up=up+excluded.up, down=down+excluded.down, requests=requests+1",
            (user_id, today().isoformat(), up, down))

    def proxy_total_today(self) -> int:
        day = today().isoformat()
        if day != self.proxy_day:
            self.proxy_day, self.proxy_bytes = day, 0
        return self.proxy_bytes

    def usage_since(self, user_id: str, days: int, table: str = "usage") -> dict:
        since = (today() - timedelta(days=days - 1)).isoformat()
        up, down, req = self.db.execute(
            f"SELECT COALESCE(SUM(up),0), COALESCE(SUM(down),0), COALESCE(SUM(requests),0) FROM {table} "
            "WHERE user_id=? AND day>=?", (user_id, since)).fetchone()
        return {"up": up, "down": down, "requests": req}

    def usage_summary(self, user_id: str) -> dict:
        row = self.db.execute("SELECT issued_day, last_used_day FROM tokens WHERE user_id=?", (user_id,)).fetchone()
        return {"today": self.usage_since(user_id, 1), "last7": self.usage_since(user_id, 7),
                "last30": self.usage_since(user_id, 30),
                "proxy": {"last30": self.usage_since(user_id, 30, "proxy_usage")},
                "issuedDay": row[0] if row else None, "lastUsedDay": row[1] if row else None}

    def overall_stats(self) -> dict:
        """全体的粗略数字，不带任何人的 ID。"""
        q = lambda sql, *a: self.db.execute(sql, a).fetchone()
        out = {"holders": q("SELECT COUNT(*) FROM tokens")[0],
               "issuedToday": q("SELECT COUNT(*) FROM tokens WHERE issued_day=?", today().isoformat())[0],
               "banned": q("SELECT COUNT(*) FROM banned")[0]}
        for key, days in (("today", 1), ("last7", 7), ("last30", 30)):
            since = (today() - timedelta(days=days - 1)).isoformat()
            users, up, down, req = q("SELECT COUNT(DISTINCT user_id), COALESCE(SUM(up),0), COALESCE(SUM(down),0), "
                                     "COALESCE(SUM(requests),0) FROM usage WHERE day>=?", since)
            out[key] = {"users": users, "up": up, "down": down, "requests": req}
        since = (today() - timedelta(days=29)).isoformat()
        users, up, down, req = q("SELECT COUNT(DISTINCT user_id), COALESCE(SUM(up),0), COALESCE(SUM(down),0), "
                                 "COALESCE(SUM(requests),0) FROM proxy_usage WHERE day>=?", since)
        out["proxy30"] = {"users": users, "up": up, "down": down, "requests": req}
        return out

    def prune(self):
        t = today()
        self.db.execute("DELETE FROM tokens WHERE last_used_day<?",
                        ((t - timedelta(days=TOKEN_IDLE_DAYS)).isoformat(),))
        for table in ("usage", "proxy_usage"):
            self.db.execute(f"DELETE FROM {table} WHERE day<?", ((t - timedelta(days=USAGE_KEEP_DAYS - 1)).isoformat(),))

    async def recheck_member(self, user_id: str):
        """每个账号每天最多查一次：退群或没了「已验证」身份组就作废令牌。查询失败不动令牌，下次再查。"""
        if user_id in self.checking or not self.bot_token:
            return
        self.checking.add(user_id)
        try:
            async with self.discord.get(f"{API}/guilds/{self.guild_id}/members/{user_id}",
                                        headers={"Authorization": f"Bot {self.bot_token}"}) as r:
                if r.status == 404:
                    self.revoke(user_id)
                    return
                if r.status != 200:
                    return
                member = await r.json()
            if self.verified_role_ids.isdisjoint(member.get("roles", [])):
                self.revoke(user_id)
                return
            self.db.execute("UPDATE tokens SET checked_day=? WHERE user_id=?", (today().isoformat(), user_id))
        except Exception as e:  # 网络问题不影响转发
            log.warning("member recheck failed: %s", type(e).__name__)
        finally:
            self.checking.discard(user_id)

    # ---------- HTTP ----------

    @staticmethod
    def relay_error(status: int, code: str, message: str, **headers) -> web.Response:
        return web.json_response({"error": code, "message": message}, status=status, headers={
            **CORS_HEADERS, "X-Amsg-Relay-Error": code, **headers})

    def check_token_and_quota(self, token: str, proxy: bool = False) -> tuple[str | None, web.Response | None]:
        """令牌、限速、当日流量都过了返回 (user_id, None)，否则返回 (None, 报错响应)。
        调用方要用 `is not None` 判断：aiohttp 的响应对象是个空字典，直接当布尔值是假。"""
        auth = self.authenticate(token)
        if not auth:
            return None, self.relay_error(401, "invalid_token", "令牌无效或已过期，请在 Discord 群内重新发送 /中转令牌")
        user_id, checked_day = auth
        if checked_day != today().isoformat():
            asyncio.create_task(self.recheck_member(user_id))
        # 其他联网功能用自己的令牌桶和额度：刷歌刷帖用完了，主动消息照常
        wait = self.take_rate(f"proxy:{user_id}" if proxy else user_id)
        if wait:
            return None, self.relay_error(429, "rate_limited", "请求过于频繁，请稍后再试", **{"Retry-After": str(int(wait) + 1)})
        if proxy:
            used = self.usage_since(user_id, 1, "proxy_usage")
            if (used["up"] + used["down"] >= PROXY_DAILY_BYTES_CAP
                    or self.proxy_total_today() >= PROXY_TOTAL_DAILY_BYTES_CAP):
                return None, self.relay_error(429, "quota_exceeded", "今日其他联网功能的中转流量已用完，已改为直连")
            return user_id, None
        used = self.usage_since(user_id, 1)
        if used["up"] + used["down"] >= DAILY_BYTES_CAP:
            return None, self.relay_error(429, "quota_exceeded", "今日的中转流量已用完，明天恢复；如需立即使用，可关闭中转改为直连")
        return user_id, None

    async def handle_deploy_asset(self, req: web.Request, token: str, filename: str) -> web.Response:
        if filename not in DEPLOY_FILES or req.method not in ("GET", "OPTIONS"):
            return self.relay_error(404, "not_relayable", "不是中转支持的地址")
        if req.method == "OPTIONS":
            return web.Response(status=204, headers=CORS_HEADERS)
        branch = DEPLOY_BRANCHES.get(req.rel_url.query.get("channel", "stable"))
        if not branch:
            return web.json_response({"error": "Invalid channel parameter"}, status=400, headers=CORS_HEADERS)
        user_id, err = self.check_token_and_quota(token)
        if err is not None:
            return err
        content_type, min_bytes, max_bytes = DEPLOY_FILES[filename]
        cache_key = (filename, branch)
        now = time.monotonic()
        cached = self.deploy_cache.get(cache_key)
        if cached and now - cached[0] < DEPLOY_CACHE_TTL:
            data = cached[1]
        else:
            try:
                async with self.direct.get(f"{self.deploy_raw_base}/{branch}/amsg/{filename}", allow_redirects=True) as r:
                    data = await r.read()
                    status = r.status
            except (aiohttp.ClientError, asyncio.TimeoutError):
                self.record_usage(user_id, 0, 0)
                return self.relay_error(502, "upstream_unreachable", "中转拉取部署代码失败")
            if status != 200 or not (min_bytes <= len(data) <= max_bytes):
                self.record_usage(user_id, 0, len(data))
                return self.relay_error(502, "upstream_unreachable", f"中转拉取部署代码失败（HTTP {status}）")
            self.deploy_cache[cache_key] = (now, data)
        self.record_usage(user_id, 0, len(data))
        return web.Response(body=data, status=200, headers={**CORS_HEADERS, "Content-Type": content_type})

    async def handle_cf_api(self, req: web.Request, token: str) -> web.Response:
        if req.method == "OPTIONS":
            return web.Response(status=204, headers=CORS_HEADERS)
        if req.method not in ("GET", "POST"):
            return web.json_response({"error": "Method not allowed"}, status=405, headers=CORS_HEADERS)
        user_id, err = self.check_token_and_quota(token)
        if err is not None:
            return err
        if req.method == "GET":
            payload = json.dumps({
                "ok": True,
                "relay": "cf-api",
                "upstream": "api.cloudflare.com",
                "allowed": list(CF_ALLOWED_PREFIXES),
            }).encode()
            self.record_usage(user_id, 0, len(payload))
            return web.Response(body=payload, status=200, headers={
                **CORS_HEADERS, "Content-Type": "application/json; charset=utf-8"})
        api_path = req.rel_url.query.get("path", "")
        if not api_path.startswith("/") or "://" in api_path or ".." in api_path:
            return web.json_response({"error": "Invalid path parameter"}, status=400, headers=CORS_HEADERS)
        if not any(api_path == p or api_path.startswith(p + "/") or api_path.startswith(p + "?")
                   for p in CF_ALLOWED_PREFIXES):
            return web.json_response({
                "error": "This proxy only relays account-scoped Cloudflare API paths",
                "allowed": list(CF_ALLOWED_PREFIXES),
            }, status=403, headers=CORS_HEADERS)
        cf_method = (req.headers.get("X-CF-Method") or "GET").upper()
        if cf_method not in CF_ALLOWED_METHODS:
            return web.json_response({"error": "CF method not allowed"}, status=400, headers=CORS_HEADERS)
        base_url = URL(self.cf_api_base)
        target_str = self.cf_api_base + api_path
        try:
            parsed_cf = URL(target_str, encoded=target_str.isascii())
        except ValueError:
            return web.json_response({"error": "Invalid path parameter"}, status=400, headers=CORS_HEADERS)
        if parsed_cf.host != base_url.host or not parsed_cf.raw_path.startswith(base_url.raw_path + "/"):
            return web.json_response({"error": "Refusing to relay off api.cloudflare.com"}, status=400, headers=CORS_HEADERS)
        cf_auth = req.headers.get("Authorization")
        if not cf_auth:
            return web.json_response({"error": "Missing Authorization header"}, status=401, headers=CORS_HEADERS)
        cf_headers = {"Authorization": cf_auth}
        if req.headers.get("Content-Type"):
            cf_headers["Content-Type"] = req.headers["Content-Type"]
        cf_body = await req.read() if cf_method not in ("GET", "DELETE") else b""
        try:
            async with self.direct.request(cf_method, parsed_cf, headers=cf_headers,
                                           data=cf_body or None, allow_redirects=False) as upstream:
                resp_body = await upstream.read()
                status = upstream.status
                resp_ct = upstream.headers.get("Content-Type") or "application/json; charset=utf-8"
        except (aiohttp.ClientError, asyncio.TimeoutError):
            self.record_usage(user_id, len(cf_body), 0)
            return self.relay_error(502, "upstream_unreachable", "中转无法连接 Cloudflare 接口")
        self.record_usage(user_id, len(cf_body), len(resp_body))
        return web.Response(body=resp_body, status=status, headers={**CORS_HEADERS, "Content-Type": resp_ct})

    async def handle_proxy(self, req: web.Request, token: str, tail: str) -> web.StreamResponse:
        """转给官方主代理。报错码分两种：upstream_interrupted 表示请求可能已经送达，客户端不能自动重发
        下单、发评论这类请求；其余报错码都表示还没送出去，改走直连是安全的。"""
        path = "/" + tail
        if not PROXY_PATH_ALLOWLIST.match(path) or req.method not in ("GET", "POST", "OPTIONS"):
            return self.relay_error(404, "not_relayable", "不是中转支持的地址")
        if req.method == "OPTIONS":
            # 预检在这里答掉，省一趟来回；主代理按原样放行这些请求头
            return web.Response(status=204, headers={
                **CORS_HEADERS, "Access-Control-Allow-Headers": req.headers.get("Access-Control-Request-Headers", "*")})
        user_id, err = self.check_token_and_quota(token, proxy=True)
        if err is not None:
            return err
        body = await req.read()
        if len(body) > PROXY_MAX_BODY:
            return self.relay_error(413, "body_too_large", "请求过大，无法经中转转发")
        return await self.forward(req, user_id, PROXY_HOST, path, body, proxy=True)

    async def handle(self, req: web.Request) -> web.StreamResponse:
        m = TOKEN_PATH.match(req.rel_url.raw_path)
        if not m:
            return self.relay_error(404, "not_relayable", "不是中转支持的地址")
        token, rest = m.groups()
        if req.headers.get("Origin") not in self.allowed_origins:
            return self.relay_error(403, "unofficial_client",
                                    "为防止二改中修改过的主动消息逻辑产生未经认证的流量，非官方版本不能使用官方中转")
        if "Upgrade" in req.headers:
            return self.relay_error(404, "not_relayable", "中转仅转发主动消息 2.0 的接口")

        if rest == "_usage":
            if req.method == "OPTIONS":
                return web.Response(status=204, headers=CORS_HEADERS)
            if req.method != "GET":
                return self.relay_error(404, "not_relayable", "不是中转支持的地址")
            auth = self.authenticate(token)
            if not auth:
                return self.relay_error(401, "invalid_token", "令牌无效或已过期，请在 Discord 群内重新发送 /中转令牌")
            return web.json_response(self.usage_summary(auth[0]), headers=CORS_HEADERS)

        if rest.startswith("_deploy/"):
            return await self.handle_deploy_asset(req, token, rest[len("_deploy/"):])

        if rest == "_cf-api":
            return await self.handle_cf_api(req, token)

        if rest.startswith("_proxy/"):
            return await self.handle_proxy(req, token, rest[len("_proxy/"):])

        if rest.startswith("_apps/"):
            return await self.handle_apps(req, token, rest[len("_apps/"):])

        host, _, tail = rest.partition("/")
        path = "/" + tail
        if req.method not in ALLOWED_METHODS or not HOST_RE.match(host) or not PATH_ALLOWLIST.match(path):
            return self.relay_error(404, "not_relayable", "中转仅转发主动消息 2.0 的接口")

        user_id, err = self.check_token_and_quota(token)
        if err is not None:
            return err

        return await self.forward(req, user_id, host, path, await req.read())

    # ----- 应用内送审 -----
    #
    # 认人之后走和 Discord 命令同一段处理。报错都是 {error, message}，error 是给应用判断的代号。

    async def handle_apps(self, req: web.Request, token: str, action: str) -> web.Response:
        if req.headers.get("Origin") in APPS_BLOCKED_ORIGINS:
            return self.relay_error(403, "unofficial_client", "此版本不提供应用内送审，请前往官方 Discord 社区送审")
        if req.method == "OPTIONS":
            return web.Response(status=204, headers=CORS_HEADERS)
        logout = (req.method, action) == ("POST", "logout")
        job = self.APP_ACTIONS.get((req.method, action))
        if not job and not logout:
            return self.relay_error(404, "not_relayable", "不是中转支持的地址")
        if not self.review_configured():
            return self.relay_error(503, "not_open", "应用内送审尚未开放")
        try:
            if logout:  # 退出登录不用核对身份；中转令牌不在这里作废，也不往外发
                if APPS_CREDENTIAL.fullmatch(token):
                    await self.call_review("POST", "/admin/session", json={"credential": token, "end": True})
                return web.json_response({"ok": True}, headers=CORS_HEADERS)
            user_id = await self.apps_user(token)
            if self.take_rate(f"apps:{user_id}"):
                raise Refused("rate_limited", "请求过于频繁，请稍后再试", 429)
            if self.is_banned(user_id):  # 令牌被停用且禁止重新领取的人，换成 Discord 登录也不行
                raise Refused("blocked", "你的账号已被管理员停用，不能送审", 403)
            await self.check_member(user_id)
            # 身份、频率、成员都核对过才读请求体：来源头可以伪造，不能让没凭证的人把内容堆进内存
            try:
                raw = await req.clone(client_max_size=APPS_MAX_BODY + 1).read()  # 到上限就断，不整个读完再量
                body = json.loads(raw) if raw else {}
            except (ValueError, web.HTTPRequestEntityTooLarge):
                body = None
            if not isinstance(body, dict):
                raise Refused("invalid_request", "请求内容有误", 400)
            return web.json_response(await job(self, user_id, body), headers=CORS_HEADERS)
        except Refused as e:
            return web.json_response({"error": e.code, "message": e.plain, **e.extra}, status=e.status, headers={
                **CORS_HEADERS, "X-Amsg-Relay-Error": e.code})
        except (aiohttp.ClientError, asyncio.TimeoutError) as e:
            log.warning("apps %s unreachable: %s", action, type(e).__name__)
            return self.relay_error(502, "review_unavailable", "无法连接审核服务或 Discord，请稍后再试")
        except Exception as e:
            log.error("apps %s failed: %s", action, type(e).__name__)
            return self.relay_error(502, "review_unavailable", "处理时发生错误，请稍后再试")

    async def apps_user(self, token: str) -> str:
        """中转令牌或送审凭证 → Discord 账号 ID，两条路归到同一个人，次数和封禁共用。"""
        if APPS_CREDENTIAL.fullmatch(token):
            status, result = await self.call_review("POST", "/admin/session", json={"credential": token})
            if status != 200 or not isinstance(result, dict):
                raise self.refused(status, result)
            if not result.get("authorId"):
                raise Refused("invalid_session", "登录已失效，请重新登录", 401)
            return str(result["authorId"])
        auth = self.authenticate(token)
        if not auth:
            raise Refused("invalid_token", "中转令牌无效或已过期，请在 Discord 群内重新领取", 401)
        return auth[0]

    async def check_member(self, user_id: str):
        """在 Discord 里送审，前提是人在社区里、没被禁言；应用里送审照同样的条件核对。被封禁的人查不到成员信息。"""
        now = time.monotonic()
        if now - self.members.get(user_id, -APPS_MEMBER_TTL) < APPS_MEMBER_TTL:
            return
        status, member = await self.bot_api("GET", f"/guilds/{self.guild_id}/members/{user_id}", "member check")
        if status == 404:
            raise Refused("not_member", "你的 Discord 账号不在官方社区中，请加入社区后再试", 403)
        if status >= 300 or not isinstance(member, dict):
            raise Refused("discord_unavailable", "无法向 Discord 核对账号，请稍后再试", 502)
        muted = member.get("communication_disabled_until")
        if member.get("pending") or (muted and datetime.fromisoformat(muted.replace("Z", "+00:00")) > datetime.now(timezone.utc)):
            raise Refused("blocked", "你的 Discord 账号目前无法在社区中发言，不能送审", 403)
        self.members = {u: t for u, t in self.members.items() if now - t < APPS_MEMBER_TTL}
        self.members[user_id] = now

    async def apps_submission(self, user_id: str, job) -> dict:
        """送审、换截图、改简介：和 Discord 里共用「同一人同时只办一件」。"""
        if user_id in self.submitting:
            raise Refused("busy", self.SUBMITTING)
        # 送审另有每天的次数；这一道防的是拿脚本反复验包，或者往审核频道连发换图、改简介
        if self.take_rate(f"submit:{user_id}", APPS_SUBMIT_BURST, APPS_SUBMIT_PER_SEC):
            raise Refused("rate_limited", "提交过于频繁，请稍后再试", 429)
        self.submitting.add(user_id)
        try:
            return {"ok": True, "superseded": await job()}
        finally:
            self.submitting.discard(user_id)

    @staticmethod
    def apps_field(body: dict, name: str, kind: type = str):
        value = body.get(name)
        if not isinstance(value, kind) or value == "" or (name == "appId" and not APP_ID_RE.fullmatch(value)):
            raise Refused("invalid_request", "请求内容有误", 400)
        return value

    async def apps_overview(self, user_id: str, body: dict) -> dict:
        (rows, state, (status, history)) = await asyncio.gather(
            self.lookup_rows(user_id, "author"), self.submission_state(author=user_id),
            self.call_review("GET", "/admin/submissions/history", params={"author": user_id}))
        if rows is None or state is None or status != 200 or not isinstance(history, dict):
            raise Refused("review_unavailable", self.STATE_FAILED, 502)
        keep = ("appId", "name", "version", "fingerprint", "status", "revokeReason", "description", "zipBytes",
                "approvedAt", "contentFlags", "screenshots", "postUrl", "listed", "unlistedReason")
        return {
            "today": {"used": state.get("today", 0), "limit": REVIEW_SUBMITS_PER_DAY},
            "limits": {"packageBytes": REVIEW_PACKAGE_MAX, "screenshots": REVIEW_SHOTS_MAX,
                       "screenshotBytes": REVIEW_SHOT_MAX, "notes": REVIEW_NOTES_MAX, "description": REVIEW_DESCRIPTION_MAX},
            # publicListing 是作者开没开展示，listed 是应用市场里现在有没有，没有时 unlistedReason 写着原因
            "apps": [{**{k: r.get(k) for k in keep}, "publicListing": bool(r.get("publicListing")),
                      "autoPublish": bool(r.get("autoPublish")),
                      "canPublish": r.get("status") == "reviewed" and not r.get("postUrl")
                      and bool(self.market_forum(normalize_flags(r.get("contentFlags"))))} for r in rows],
            "submissions": history.get("submissions") or [],
        }

    async def apps_upload(self, user_id: str, body: dict) -> dict:
        """发上传凭单。包和截图由应用拿着它直接传给审核 Worker，不经过中转机。"""
        if body.get("kind") == "package":  # 次数用完了就别让人白传一遍
            self.check_quota(await self.submission_state(author=user_id))
        status, result = await self.call_review("POST", "/admin/uploads/create", json={
            "authorId": user_id, "kind": body.get("kind"), "screenshots": body.get("screenshots", 0)})
        if status != 200 or not isinstance(result, dict):
            raise self.refused(status, result)
        return {"uploadId": result["uploadId"], "uploadUrl": f"{self.app_review_url}/uploads/{result['uploadId']}",
                "expiresAt": result["expiresAt"]}

    async def apps_submit(self, user_id: str, body: dict) -> dict:
        upload_id = self.apps_field(body, "uploadId")
        notes = str(body.get("notes") or "").strip()
        if len(notes) > REVIEW_NOTES_MAX:
            raise Refused("invalid_request", f"更新内容最多 {REVIEW_NOTES_MAX} 字", 400)
        return await self.apps_submission(user_id, lambda: self.submit_package(user_id, notes, upload_id=upload_id))

    async def apps_screenshots(self, user_id: str, body: dict) -> dict:
        app_id, upload_id = self.apps_field(body, "appId"), self.apps_field(body, "uploadId")
        return await self.apps_submission(user_id, lambda: self.submit_shots(user_id, app_id, upload_id=upload_id))

    async def apps_description(self, user_id: str, body: dict) -> dict:
        app_id, text = self.apps_field(body, "appId"), self.apps_field(body, "description").strip()
        return await self.apps_submission(user_id, lambda: self.submit_desc(user_id, app_id, text))

    async def apps_consent(self, user_id: str, body: dict) -> dict:
        return await self.apps_switch("/admin/set-consent", {
            "appId": self.apps_field(body, "appId"), "authorId": user_id, "public": self.apps_field(body, "public", bool)},
            ("public", "listed", "unlistedReason"))

    async def apps_auto_publish(self, user_id: str, body: dict) -> dict:
        return await self.apps_switch("/admin/set-auto-publish", {
            "appId": self.apps_field(body, "appId"), "authorId": user_id,
            "autoPublish": self.apps_field(body, "autoPublish", bool)}, ("autoPublish",))

    async def apps_switch(self, path: str, payload: dict, keep: tuple) -> dict:
        status, result = await self.call_review("POST", path, json=payload)
        if status != 200 or not isinstance(result, dict):
            raise self.refused(status, result)
        return {"ok": True, **{k: result.get(k) for k in keep}}

    async def apps_publish(self, user_id: str, body: dict) -> dict:
        app_id = self.apps_field(body, "appId")
        rows = await self.lookup_rows(user_id, "author")
        if rows is None:
            raise Refused("review_unavailable", self.LOOKUP_FAILED, 502)
        row = next((r for r in rows if r.get("appId") == app_id), None)
        if not row:
            raise Refused("app_not_found", "未在你名下找到此 App，可能已被删除", 404)
        try:
            posted = await self.publish_once(user_id, str(row.get("fingerprint")))
        except (aiohttp.ClientError, asyncio.TimeoutError) as e:
            log.warning("publish unreachable: %s", type(e).__name__)
            raise Refused("publish_failed", self.PUBLISH_UNKNOWN, 502)
        return {"ok": True, "postUrl": posted.url, "recorded": posted.recorded, "note": posted.note}

    async def apps_delete(self, user_id: str, body: dict) -> dict:
        result, failed = await self.delete_app(user_id, self.apps_field(body, "appId"))
        return {"ok": True, "incomplete": bool(failed or result.get("cleanupFailed"))}

    APP_ACTIONS = {
        ("GET", "overview"): apps_overview, ("POST", "upload"): apps_upload, ("POST", "submit"): apps_submit,
        ("POST", "screenshots"): apps_screenshots, ("POST", "description"): apps_description,
        ("POST", "consent"): apps_consent, ("POST", "auto-publish"): apps_auto_publish,
        ("POST", "publish"): apps_publish, ("POST", "delete"): apps_delete,
    }

    async def forward(self, req: web.Request, user_id: str, host: str, path: str, body: bytes,
                      proxy: bool = False) -> web.StreamResponse:
        headers = [(k, v) for k, v in req.headers.items() if k.lower() not in DROP_REQUEST_HEADERS]
        url = URL.build(scheme=self.upstream_scheme, host=host, path=path,
                        query_string=req.rel_url.raw_query_string, encoded=True)
        down = 0
        trace = {"sent": False}
        try:
            try:
                session, extra = (self.proxy, {"trace_request_ctx": trace}) if proxy else (self.upstream, {})
                upstream = await session.request(req.method, url, headers=headers, data=body or None,
                                                 allow_redirects=False, skip_auto_headers=("User-Agent",), **extra)
            except (aiohttp.ClientError, asyncio.TimeoutError):
                if not proxy:
                    return self.relay_error(502, "upstream_unreachable", "中转无法连接你的 Worker")
                if not trace["sent"]:
                    return self.relay_error(502, "upstream_unreachable", "中转无法连接网络代理")
                return self.relay_error(502, "upstream_interrupted", "中转和网络代理的连接中断，请求可能已经送达")
            async with upstream:
                resp = web.StreamResponse(status=upstream.status, reason=upstream.reason)
                for k, v in upstream.headers.items():
                    if k.lower() not in DROP_RESPONSE_HEADERS:
                        resp.headers.add(k, v)
                await resp.prepare(req)
                async for chunk in upstream.content.iter_any():
                    down += len(chunk)
                    await resp.write(chunk)
                await resp.write_eof()
                return resp
        finally:
            if proxy:
                self.proxy_total_today()  # 跨天先清零
                self.proxy_bytes += len(body) + down
            self.record_usage(user_id, len(body), down, "proxy_usage" if proxy else "usage")

    def make_runner(self) -> web.AppRunner:
        app = web.Application(client_max_size=MAX_BODY, middlewares=[close_if_body_unread])
        app.router.add_route("*", "/{tail:.*}", self.handle)
        # 不写访问日志；auto_decompress=False 让 gzip 请求体原样转给 Worker（默认会被 aiohttp 解压，Worker 再解一次就坏了）
        # 默认单个请求头只收 8 KB，整段粘贴的网易云、小红书 Cookie 可能更长
        return web.AppRunner(app, access_log=None, auto_decompress=False, max_field_size=32 * 1024)

    # ---------- Discord ----------

    async def reply(self, it: dict, content: str | dict):
        """字符串回成只有本人看得到的消息；dict 原样作为公开消息发出（面板）。"""
        data = content if isinstance(content, dict) else {"content": content, "flags": 64}
        async with self.discord.post(f"{API}/interactions/{it['id']}/{it['token']}/callback",
                                     json={"type": 4, "data": data}) as r:
            if r.status >= 300:
                log.warning("interaction reply failed: %s", r.status)

    def handle_command(self, it: dict) -> str | dict | None:
        """返回要回给用户的话；不是本服务的命令或按钮返回 None（留给同一机器人的其他进程处理）。"""
        data = it.get("data", {})
        if it.get("type") == 2 and data.get("name") in COMMAND_NAMES:
            name = data["name"]
        elif it.get("type") == 3 and data.get("custom_id") in BUTTON_ACTIONS:
            name = BUTTON_ACTIONS[data["custom_id"]]
        else:
            return None
        member = it.get("member")
        if it.get("guild_id") != self.guild_id or not member:
            return "此命令仅可在 SullyOS 群内使用。"
        user_id = member["user"]["id"]

        if name == "中转令牌":
            if self.is_banned(user_id):
                return "你的中转权限已被管理员停用。"
            if self.verified_role_ids.isdisjoint(member.get("roles", [])):
                return "请先完成群内验证（获得「已验证」身份组），再领取中转令牌。"
            token = self.issue_token(user_id)
            return ("你的中转令牌（仅显示一次，之前的令牌已作废）：\n"
                    f"```\n{token}\n```\n"
                    "复制到 SullyOS → 设置 → 大陆连接优化 → 中转令牌。"
                    f"连续 {TOKEN_IDLE_DAYS} 天未使用将自动失效；如有泄露，请重新领取，旧令牌随即作废。")

        if name == "中转流量":
            s = self.usage_summary(user_id)
            lines = [f"{label}：上传 {format_bytes(v['up'])} · 下载 {format_bytes(v['down'])} · {v['requests']} 次请求"
                     for label, v in (("今天", s["today"]), ("近 7 天", s["last7"]), ("近 30 天", s["last30"]))]
            p = self.usage_since(user_id, 30, "proxy_usage")
            if p["requests"]:
                lines.append(f"其他联网功能近 30 天：上传 {format_bytes(p['up'])} · 下载 {format_bytes(p['down'])} · "
                             f"{p['requests']} 次请求")
            status = (f"令牌领取于 {s['issuedDay']}，最近使用 {s['lastUsedDay']}。" if s["issuedDay"]
                      else "你当前没有有效的中转令牌，请点击面板上的「领取 / 重置令牌」或发送 /中转令牌 领取。")
            return "\n".join(lines + [status, f"按北京时间切日，记录保留 {USAGE_KEEP_DAYS} 天。"])

        if self.admin_role_id not in member.get("roles", []):
            return "仅管理员可使用此命令。"
        if name == "中转面板":
            return PANEL_MESSAGE
        if name == "中转统计":
            s = self.overall_stats()
            lines = [f"持有令牌 {s['holders']} 人（今天新领 {s['issuedToday']} 个），禁止领取 {s['banned']} 人。"]
            lines += [f"{label}：{v['users']} 人使用 · 上传 {format_bytes(v['up'])} · 下载 {format_bytes(v['down'])} · "
                      f"{v['requests']} 次请求"
                      for label, v in (("今天", s["today"]), ("近 7 天", s["last7"]), ("近 30 天", s["last30"]))]
            p = s["proxy30"]
            lines.append(f"其他联网功能近 30 天：{p['users']} 人使用 · 上传 {format_bytes(p['up'])} · "
                         f"下载 {format_bytes(p['down'])} · {p['requests']} 次请求")
            return "\n".join(lines + ["按北京时间切日。"])
        options = {o["name"]: o["value"] for o in it["data"].get("options", [])}
        target = options["用户"]
        if name == "中转吊销":
            removed = self.revoke(target)
            if options.get("禁止重新领取"):
                self.db.execute("INSERT OR IGNORE INTO banned(user_id) VALUES(?)", (target,))
            return (f"<@{target}> 的令牌已吊销。" if removed else f"<@{target}> 没有令牌，无需吊销。") + \
                ("该用户不可再领取。" if options.get("禁止重新领取") else "")
        if name == "中转解封":
            self.db.execute("DELETE FROM banned WHERE user_id=?", (target,))
            return f"<@{target}> 可重新领取中转令牌。"
        return None

    async def on_interaction(self, it: dict):
        try:
            content = self.handle_command(it)
            if content is not None:
                await self.reply(it, content)
        except Exception as e:
            log.error("interaction failed: %s", type(e).__name__)

    async def register_commands(self):
        auth = {"Authorization": f"Bot {self.bot_token}"}
        async with self.discord.get(f"{API}/applications/@me", headers=auth) as r:
            r.raise_for_status()
            app_id = (await r.json())["id"]
        # 全局命令逐条 upsert：同一机器人的另一个进程会整份覆盖「群命令」清单，碰不到这里
        for cmd in COMMANDS:
            # 连发几条就会撞 429，按 Discord 给的 retry_after 等一下再发，不然排在后面的命令会被跳过
            for _ in range(5):
                async with self.discord.post(f"{API}/applications/{app_id}/commands", headers=auth, json=cmd) as r:
                    if r.status == 429:
                        await asyncio.sleep(float((await r.json()).get("retry_after", 1)) + 0.2)
                        continue
                    if r.status >= 300:
                        log.error("register %s failed: %s %s", cmd["name"], r.status, (await r.text())[:200])
                    break

    async def gateway_loop(self):
        backoff = 1
        while True:
            try:
                async with self.discord.ws_connect(GATEWAY, max_msg_size=0) as ws:
                    hello = await ws.receive_json()
                    interval = hello["d"]["heartbeat_interval"] / 1000
                    state = {"seq": None, "acked": True}

                    async def heartbeat():
                        await asyncio.sleep(interval * random.random())
                        while True:
                            if not state["acked"]:  # 上一跳没回音，连接已经僵死
                                await ws.close(code=4000)
                                return
                            state["acked"] = False
                            await ws.send_json({"op": 1, "d": state["seq"]})
                            await asyncio.sleep(interval)

                    beat = asyncio.create_task(heartbeat())
                    try:
                        await ws.send_json({"op": 2, "d": {"token": self.bot_token, "intents": 0, "properties": {
                            "os": "linux", "browser": "sullyos-relay", "device": "sullyos-relay"}}})
                        async for msg in ws:
                            if msg.type != aiohttp.WSMsgType.TEXT:
                                break
                            p = json.loads(msg.data)
                            if p.get("s") is not None:
                                state["seq"] = p["s"]
                            op = p.get("op")
                            if op == 0 and p.get("t") == "READY":
                                backoff = 1
                                log.info("gateway ready")
                            elif op == 0 and p.get("t") == "INTERACTION_CREATE":
                                asyncio.create_task(self.on_interaction(p["d"]))
                            elif op == 1:
                                await ws.send_json({"op": 1, "d": state["seq"]})
                            elif op == 11:
                                state["acked"] = True
                            elif op in (7, 9):
                                break
                    finally:
                        beat.cancel()
                    if ws.close_code in FATAL_GATEWAY_CLOSE:
                        log.error("gateway closed with fatal code %s, giving up", ws.close_code)
                        return
            except Exception as e:
                log.warning("gateway error: %s", type(e).__name__)
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, 60)

    async def maintenance_loop(self):
        while True:
            try:
                self.prune()
            except Exception as e:
                log.error("prune failed: %s", type(e).__name__)
            try:
                await self.sync_stable_api()
            except Exception as e:
                log.error("stable api sync failed: %s", type(e).__name__)
            await asyncio.sleep(3600)


async def main():
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    relay = Relay(os.environ.get("RELAY_DB", "/var/lib/amsg-relay/relay.db"),
                  guild_id=os.environ["DISCORD_GUILD_ID"], verified_role_ids=os.environ["DISCORD_VERIFIED_ROLE_ID"],
                  admin_role_id=os.environ["DISCORD_ADMIN_ROLE_ID"], bot_token=os.environ["DISCORD_TOKEN"])
    await relay.start()
    # 服务日志只有启动、gateway 状态和不带用户信息的错误类型
    runner = relay.make_runner()
    await runner.setup()
    await web.TCPSite(runner, "127.0.0.1", int(os.environ.get("RELAY_PORT", "8787"))).start()
    try:
        await relay.register_commands()
    except Exception as e:
        log.error("command registration failed: %s", type(e).__name__)
    await asyncio.gather(relay.gateway_loop(), relay.maintenance_loop())


if __name__ == "__main__":
    asyncio.run(main())
