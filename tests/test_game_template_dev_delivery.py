import hashlib
import importlib.util
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

file = Path(__file__).resolve().parents[1] / 'scripts/deploy-game-templates-dev.py'
spec = importlib.util.spec_from_file_location('delivery', file)
delivery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(delivery)
delivery.FILES = 'https://prism.test/files/'
commit = '1' * 40
player = delivery.FILES + 'a' * 64


def game(slug):
    return dict(id=slug, bundle=dict(sha256='b' * 64, bytes=123), title='Game', controls='Tap',
                description='Test game', i18n={'zh-CN': dict(title='测试游戏')})


def fixture():
    page = dict(pageId='templates.game', games=[
        dict(id='hidden', isVisible=False, name='Jeu', controls='Touchez', summary='Résumé', tags=['featured'],
             coverImageUrl='custom-cover', url='custom-preview'),
        dict(id='cms-only', url='custom'), dict(id='withdrawn', isVisible=True),
    ])
    manifest = dict(schemaVersion=1, commit=commit, games=[game('new'), game('hidden')], withdrawn=['withdrawn'])
    return manifest, dict(publicationId='old', content={'fr': page, 'en': json.loads(json.dumps(page))})


class DeliveryTest(unittest.TestCase):
    def test_merge_preserves_editorial_choices_and_translations(self):
        manifest, release = fixture()
        pages, changed, added = delivery.plan(manifest, release, player)
        self.assertEqual(added, {'new'})
        self.assertEqual(changed, {'withdrawn', 'hidden', 'new'})
        hidden, custom, withdrawn, new = pages['fr']['games']
        self.assertEqual(hidden['name'], 'Jeu')
        self.assertEqual(hidden['tags'], ['featured'])
        self.assertEqual(hidden['url'], 'custom-preview')
        self.assertEqual(hidden['coverImageUrl'], 'custom-cover')
        self.assertFalse(hidden['isVisible'])
        self.assertEqual(custom, release['content']['fr']['games'][1])
        self.assertFalse(withdrawn['isVisible'])
        self.assertTrue(release['content']['fr']['games'][2]['isVisible'])
        self.assertFalse(new['isVisible'])
        self.assertEqual(new['url'], player + '#' + 'b' * 64)
        self.assertEqual(pages['en']['games'][0]['name'], 'Game')
        self.assertEqual(delivery.plan(manifest, {'content': pages}, player)[1], set())

    def test_local_input_cannot_publish(self):
        with self.assertRaisesRegex(ValueError, 'read-only'):
            delivery.run(SimpleNamespace(commit=commit, manifest='local', apply=True))

    def test_internal_upload_uses_verified_staged_zip_without_public_download(self):
        data = b'new game bundle'
        digest = hashlib.sha256(data).hexdigest()
        lock = dict(sha256=digest, bytes=len(data))
        with TemporaryDirectory() as temp:
            work = Path(temp)
            staged = work / 'objects' / (digest + '.zip')
            staged.parent.mkdir()
            staged.write_bytes(data)
            args = SimpleNamespace(receipts=work, workspace='test', folder='games')
            def read_back(argv, check):
                self.assertEqual(argv[-1], delivery.FILES + digest)
                Path(argv[argv.index('--output') + 1]).write_bytes(data)
            upload = Mock()
            with patch.object(delivery.subprocess, 'check_output', return_value='404'), \
                 patch.object(delivery.subprocess, 'run', read_back):
                delivery.mirror(upload, work, args, 'demo', lock)
                argv = upload.call_args.args
                self.assertEqual(argv[argv.index('--file') + 1], str(staged))
                staged.write_bytes(b'incorrect')
                with self.assertRaisesRegex(ValueError, 'Invalid bundle bytes'):
                    delivery.mirror(upload, work, args, 'demo', lock)
                upload.assert_called_once()

    def test_build_run_must_be_a_main_push_from_the_staging_workflow(self):
        run = dict(id=50, path='.github/workflows/deploy-game-templates-dev.yml',
                   head_sha=commit, head_branch='main', head_repository={'full_name': delivery.REPO},
                   event='push', conclusion=None)
        for change in [dict(head_sha='2' * 40), dict(head_branch='feature'),
                       dict(event='pull_request'), dict(head_repository={'full_name': 'other/repo'}),
                       dict(path='.github/workflows/other.yml')]:
            with self.subTest(change=change), patch.object(delivery, 'cli_json', return_value=run | change) as api:
                with self.assertRaisesRegex(ValueError, 'No verified'):
                    delivery.from_github(commit, Path('.'), 50)
                api.assert_called_once()

    def test_dev_publish_validates_all_locales_and_only_uses_the_verified_artifact(self):
        manifest, release = fixture()
        release.update(schemaId='test-schema', version='1.0.0')
        pages = delivery.plan(manifest, release, player)[0]
        with TemporaryDirectory() as tmp:
            receipts = Path(tmp)
            args = SimpleNamespace(commit=commit, apply=True, version='1.1.0', manifest=None, player=player,
                                   workspace='workspace', folder='folder', receipts=receipts, prism='prism')
            writes = []
            remote = {}
            def cli(*argv):
                if argv[2] == 'versions':
                    return dict(items=[dict(id=remote['id'], edit_revision=2)])
                cmd = json.loads(Path(argv[argv.index('--file') + 1]).read_text())
                if cmd.get('kind') == 'resource':
                    return dict(heads=[dict(environment='dev', current_publication_id='old')])
                if cmd.get('kind') == 'content':
                    return dict(content=dict(content=remote['contents'][cmd['locale']]))
                writes.append(cmd['operation'])
                remote['id'] = cmd['versionId']
                if cmd['operation'] == 'replace-contents':
                    self.assertEqual(cmd['expectedRevision'], 1)
                    remote['contents'] = cmd['contents']
                if cmd['operation'] == 'publish-dev':
                    self.assertEqual(cmd['expectedRevision'], 2)
                    self.assertEqual(cmd['channel'], 'default')
                result = dict(result=dict(edit_revision=1), state='succeeded')
                Path(argv[-1]).write_text(json.dumps(result))
                return result
            def live():
                if 'publish-dev' in writes:
                    return dict(versionId=remote['id'], content=pages, version=args.version, publicationId='next')
                return release
            with patch.object(delivery, 'from_github', return_value=manifest), patch.object(delivery, 'published', live), \
                 patch.object(delivery, 'mirror') as mirror, patch.object(delivery, 'cli_json', cli):
                delivery.run(args)
                self.assertEqual(mirror.call_count, 2)
            self.assertEqual(writes, ['create-version', 'replace-contents', 'publish-dev'])


if __name__ == '__main__':
    unittest.main()
