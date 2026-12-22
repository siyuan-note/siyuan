"""Prepare the official CI repositories and stable Android Gradle cache keys."""

import hashlib
import os
from pathlib import Path
import re
import subprocess


WRAPPER = 'gradle/wrapper/gradle-wrapper.properties'
VERSION = re.compile(rb'(?m)^[ \t]*siyuanVersion(?:Code|Name)[ \t]*=.*\n')


def fingerprints(root, tracked):
    wrapper = hashlib.sha256((root / WRAPPER).read_bytes()).hexdigest()
    digest = hashlib.sha256()
    for name in sorted(tracked):
        if not (name.endswith(('.gradle', '.gradle.kts', '.versions.toml', '.lockfile'))
                or name.endswith(('/gradle.properties', '/verification-metadata.xml'))
                or name == 'gradle.properties'):
            continue
        data = (root / name).read_bytes().replace(b'\r\n', b'\n')
        if name == 'build.gradle':
            data = VERSION.sub(b'', data)
        digest.update(name.encode('utf-8') + b'\0' + hashlib.sha256(data).digest())
    return wrapper, digest.hexdigest()


def main():
    root = Path.cwd()
    # Keep the same official CI repository policy as the release build; no mirror fallback.
    gradle = root / 'build.gradle'
    original = gradle.read_bytes()
    gradle.write_bytes(b''.join(line for line in original.splitlines(keepends=True)
                                if b'maven.aliyun.com' not in line))
    tracked = subprocess.check_output(['git', 'ls-files', '-z'], cwd=root).decode('utf-8').split('\0')
    wrapper, inputs = fingerprints(root, tracked)
    with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as output:
        print(f'wrapper={wrapper}\ninputs={inputs}', file=output)


if __name__ == '__main__':
    main()
