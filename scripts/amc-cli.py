#!/usr/bin/env python3
"""AMC's command-line adapter for the authenticated business tool catalog."""
import argparse
import json
import os
import re
import sys
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

ORIGIN = 'https://amc-kanban.immedi.ai'
MAX_REPLY = 32 * 1024 * 1024
READ_TOOLS = frozenset((
    'get_brand_config', 'get_brand_information', 'board_list_social_accounts',
    'board_list_published_content', 'board_list_drafts', 'board_get_draft',
    'board_list_assets', 'board_get_asset', 'board_list_topics', 'board_get_topic',
    'video_list_projects', 'video_get_project', 'post_get_delivery',
))

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

class CliError(Exception):
    def __init__(self, message, details=None):
        super().__init__(message)
        self.details = details

def emit(value, out=sys.stdout):
    print(json.dumps(value, ensure_ascii=False, allow_nan=False), file=out)

def decode_envelope(raw, mime, rpc_id=1):
    try:
        if mime == 'text/event-stream':
            text = raw.decode('utf-8').replace('\r\n', '\n')
            for block in text.split('\n\n'):
                lines = [line[5:].lstrip(' ') for line in block.splitlines() if line.startswith('data:')]
                if lines:
                    item = json.loads('\n'.join(lines))
                    if isinstance(item, dict) and type(item.get('id')) is int and item['id'] == rpc_id:
                        return item
            raise CliError('AMC did not return a matching RPC response.')
        if mime != 'application/json':
            raise CliError('AMC did not return a JSON or MCP event response.')
        return json.loads(raw)
    except (UnicodeError, ValueError):
        raise CliError('AMC returned malformed data.') from None

def request(path, payload=None):
    key = os.getenv('AMC_API_KEY', '')
    if not key or key != key.strip() or not re.fullmatch(r'[!-~]+', key):
        raise CliError('Supply your AMC Personal API Key in the AMC_API_KEY environment variable.')
    opener = build_opener(NoRedirect)
    body = None if payload is None else json.dumps(payload, allow_nan=False).encode()
    headers = {'Authorization': 'Bearer ' + key, 'Accept': 'application/json, text/event-stream'}
    if body is not None:
        headers['Content-Type'] = 'application/json'
    try:
        with opener.open(Request(ORIGIN + path, data=body, headers=headers), timeout=120) as response:
            raw = response.read(MAX_REPLY + 1)
            if len(raw) > MAX_REPLY:
                raise CliError('AMC response exceeds the CLI limit; inspect the original record before retrying.')
            return decode_envelope(raw, response.headers.get_content_type())
    except HTTPError as e:
        raise CliError(f'AMC HTTP {e.code}; no automatic retry. Check the original operation before resubmitting.') from None
    except (URLError, TimeoutError, OSError):
        raise CliError('AMC connection failed or timed out; result unknown. Check the original operation before resubmitting.') from None

def rpc(method, params):
    reply = request('/api/mcp', {'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params})
    if (not isinstance(reply, dict) or reply.get('jsonrpc') != '2.0'
            or type(reply.get('id')) is not int or reply['id'] != 1):
        raise CliError('Unexpected AMC RPC envelope.')
    if 'error' in reply:
        raise CliError('AMC rejected the RPC request.', reply['error'])
    result = reply.get('result')
    if not isinstance(result, dict):
        raise CliError('AMC returned no RPC result.')
    return result

def tool_catalog():
    cursor, seen, tools = None, set(), []
    while True:
        page = rpc('tools/list', {} if cursor is None else {'cursor': cursor})
        if not isinstance(page.get('tools'), list):
            raise CliError('Invalid AMC tool catalog.')
        tools.extend(page['tools'])
        cursor = page.get('nextCursor')
        if cursor is None:
            return {'tools': tools}
        if not isinstance(cursor, str) or cursor in seen or len(seen) >= 100:
            raise CliError('Invalid AMC tool catalog cursor.')
        seen.add(cursor)

def input_object(filename):
    def reject_named_constant(value):
        raise ValueError(value)
    try:
        if filename == '-':
            data = json.load(sys.stdin, parse_constant=reject_named_constant)
        elif filename is None:
            data = {}
        else:
            with open(filename, encoding='utf-8') as f:
                data = json.load(f, parse_constant=reject_named_constant)
    except (OSError, ValueError):
        raise CliError('Supply a valid JSON object via --input FILE or --input -.') from None
    if not isinstance(data, dict):
        raise CliError('Tool arguments must be a JSON object.')
    return data

def run(args):
    if args.command == 'tools':
        return tool_catalog()
    if args.command in ('approval-confirm', 'approval-submit'):
        if not re.fullmatch(r'[a-zA-Z0-9_-]{1,128}', args.approval_id):
            raise CliError('Supply the AMC approval ID, not a URL.')
        if args.command == "approval-submit":
            return request("/api/video-assistant/confirm/" + args.approval_id + "/cli", {"delegated": True})
        data = input_object(args.receipt)
        if set(data) != {'receipt'} or not isinstance(data['receipt'], str):
            raise CliError('Supply the signed approval receipt as JSON. The CLI never issues a receipt.')
        return request('/api/video-assistant/confirm/' + args.approval_id + '/cli', data)
    if args.command == 'approval-inspect':
        if not re.fullmatch(r'[a-zA-Z0-9_-]{1,128}', args.approval_id):
            raise CliError('Supply the AMC approval ID, not a URL.')
        return request('/api/video-assistant/confirm/' + args.approval_id)
    if not re.fullmatch(r'[a-zA-Z][a-zA-Z0-9_.-]{0,127}', args.tool):
        raise CliError('Invalid tool name.')
    payload = input_object(args.input)
    if args.tool not in READ_TOOLS and not args.execute:
        raise CliError('Non-read-only or unclassified commands require --execute; AMC still enforces authorization.')
    if args.tool not in READ_TOOLS and 'requestKey' in payload and not isinstance(payload['requestKey'], str):
        raise CliError('requestKey must be a string, stable across retries.')
    result = rpc('tools/call', {'name': args.tool, 'arguments': payload})
    structured = result.get('structuredContent')
    if structured is None:
        for block in result.get('content') or []:
            if isinstance(block, dict) and block.get('type') == 'text' and isinstance(block.get('text'), str):
                try:
                    structured = json.loads(block['text'])
                except ValueError:
                    pass
                break
    if result.get('isError') or (isinstance(structured, dict) and structured.get('ok') is False):
        raise CliError('AMC tool returned an error.', result)
    return result

def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    sub.add_parser('tools', help='list current AMC MCP commands and schemas as JSON')
    call = sub.add_parser('call', help='call a business tool with JSON arguments')
    call.add_argument('tool')
    call.add_argument('--input', help='JSON file or - for stdin')
    call.add_argument('--execute', action='store_true', help='allow dispatch of a non-read-only or unclassified tool; not approval')
    review = sub.add_parser('approval-inspect', help='read an existing approval; never confirms it')
    review.add_argument('approval_id')
    submit = sub.add_parser('approval-submit', help='submit an AMC Seedance request using existing scoped delegation')
    submit.add_argument('approval_id')
    confirm = sub.add_parser('approval-confirm', help='execute a video approval already signed by the authorized host')
    confirm.add_argument('approval_id')
    confirm.add_argument('--receipt', required=True, help='JSON file or - for stdin; never put the receipt in argv')

    try:
        emit(run(parser.parse_args(argv)))
        return 0
    except CliError as error:
        emit({'ok': False, 'error': str(error), **({'details': error.details} if error.details is not None else {})}, sys.stderr)
        return 1

if __name__ == '__main__':
    sys.exit(main())
