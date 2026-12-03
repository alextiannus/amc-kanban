#!/usr/bin/env python3
import argparse
import importlib.util
import io
from pathlib import Path
import unittest
from unittest.mock import patch

path = Path(__file__).with_name('amc-cli.py')
spec = importlib.util.spec_from_file_location('amc_cli', path)
cli = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cli)

class CliTest(unittest.TestCase):
    def test_decode_json_and_stream_for_same_rpc(self):
        raw = b'{"jsonrpc":"2.0","id":1,"result":{}}'
        for data, mime in ((raw, 'application/json'), (b': ping\r\ndata: {"id":2}\r\n\r\ndata: ' + raw + b'\r\n\r\n', 'text/event-stream')):
            self.assertEqual(cli.decode_envelope(data, mime)['id'], 1)

    def test_nonmatching_stream_and_html_rejected(self):
        for raw,mime in ((b'data: {"id":42}', 'text/event-stream'), (b'<html>hello', 'text/html')):
            with self.assertRaises(cli.CliError): cli.decode_envelope(raw, mime)

    def test_tools_pages_and_cycle(self):
        with patch.object(cli, 'rpc', side_effect=[{'tools':[{'name':'one'}], 'nextCursor':'x'}, {'tools':[{'name':'two'}]}]) as send:
            self.assertEqual([x['name'] for x in cli.tool_catalog()['tools']], ['one','two'])
            send.assert_called_with('tools/list', {'cursor':'x'})
        with patch.object(cli, 'rpc', return_value={'tools':[], 'nextCursor':'x'}):
            with self.assertRaises(cli.CliError): cli.tool_catalog()

    def test_read_versus_execute_preserves_request_key(self):
        with patch.object(cli, 'rpc', return_value={}) as rpc:
            payload = argparse.Namespace(command='call', tool='video_request_generation', input='-', execute=False)
            with patch('sys.stdin', io.StringIO('{"requestKey":"same-1"}')):
                with self.assertRaises(cli.CliError): cli.run(payload)
            rpc.assert_not_called()
            payload.execute = True
            with patch('sys.stdin', io.StringIO('{"requestKey":"same-1"}')):
                cli.run(payload)
            rpc.assert_called_once_with('tools/call', {'name':'video_request_generation','arguments':{'requestKey':'same-1'}})
            cli.run(argparse.Namespace(command='call', tool='video_get_project', input=None, execute=False))

    def test_approval_is_read_only_and_not_arbitrary_url(self):
        with patch.object(cli, 'request', return_value={}) as fetch:
            cli.run(argparse.Namespace(command='approval-inspect', approval_id='appr_1'))
            fetch.assert_called_once_with('/api/video-assistant/confirm/appr_1')
            with self.assertRaises(cli.CliError):
                cli.run(argparse.Namespace(command='approval-inspect', approval_id='https://example.com/'))

    def test_cli_confirms_only_with_an_external_receipt(self):
        args=argparse.Namespace(command='approval-confirm', approval_id='a1', receipt='-')
        with patch.object(cli,'request',return_value={'state':'submitted'}) as fetch, patch('sys.stdin',io.StringIO('{"receipt":"signed.fixture"}')):
            self.assertEqual(cli.run(args)['state'],'submitted')
            fetch.assert_called_once_with('/api/video-assistant/confirm/a1/cli',{'receipt':'signed.fixture'})
        with patch('sys.stdin',io.StringIO('{"confirmed":true}')):
            with self.assertRaises(cli.CliError): cli.run(args)

    def test_rpc_errors_and_tool_error(self):
        with patch.object(cli,'request',return_value={'jsonrpc':'2.0','id':1,'error':{'code':422}}):
            with self.assertRaises(cli.CliError): cli.rpc('tools/list', {})
        with patch.object(cli,'rpc',return_value={'content':[{'type':'text','text':'{"ok":false}'}]}):
            with self.assertRaises(cli.CliError):
                cli.run(argparse.Namespace(command='call',tool='video_get_project',input=None,execute=False))

    def test_redirect_disabled(self):
        self.assertIsNone(cli.NoRedirect().redirect_request(None,None,None,None,None))

if __name__ == '__main__':
    unittest.main()
