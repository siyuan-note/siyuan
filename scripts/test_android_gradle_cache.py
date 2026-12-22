import importlib.util
from pathlib import Path
import tempfile
import unittest


spec = importlib.util.spec_from_file_location(
    'android_gradle_cache', Path(__file__).with_name('prepare-android-gradle-cache.py'))
cache = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cache)


class AndroidGradleCacheTests(unittest.TestCase):
    def test_version_bumps_reuse_dependencies_but_dependency_changes_do_not(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            wrapper = root / cache.WRAPPER
            wrapper.parent.mkdir(parents=True)
            wrapper.write_bytes(b'distributionUrl=one\n')
            gradle = root / 'build.gradle'
            gradle.write_bytes(b'    siyuanVersionCode = 555\n    siyuanVersionName = "3.9.1-rc.1"\nclasspath "agp:one"\n')
            files = ['build.gradle', cache.WRAPPER]
            one = cache.fingerprints(root, files)
            gradle.write_bytes(b'    siyuanVersionCode = 556\r\n    siyuanVersionName = "3.9.1-rc.2"\r\nclasspath "agp:one"\r\n')
            self.assertEqual(cache.fingerprints(root, files), one)
            gradle.write_bytes(b'classpath "agp:two"\n')
            two = cache.fingerprints(root, files)
            self.assertEqual(one[0], two[0])
            self.assertNotEqual(one[1], two[1])
            wrapper.write_bytes(b'distributionUrl=two\n')
            self.assertNotEqual(cache.fingerprints(root, files)[0], one[0])


if __name__ == '__main__':
    unittest.main()
