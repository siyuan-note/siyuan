// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/siyuan-note/filelock"
)

// storageChange 是一次已登记且尚未结束的存储修改，见 changeStorage。
type storageChange struct {
	abs         string
	change      func() error
	settles     []func(err error) // 按调用顺序排列，被替换的写入与替换它的写入一起结束
	replaceable bool              // 尚未开始的写入，之后对同一文件的写入可以直接替换它
	finished    chan struct{}
}

// changeStorage 登记对存储路径 abs 的一次修改并立即返回，change 在后台执行，结束后以其结果调用一次 settle。涉及同一路径或其
// 上级目录的修改按登记顺序依次执行，否则先调用的写入可能覆盖后调用的写入；互不相关的修改并行执行。tree 为 true 表示修改会影响 abs
// 之下的全部路径，需要同时等待它们先前的修改结束；为 false 表示写入 abs 的全部内容，可以替换对同一文件尚未开始的写入，连续保存同一
// 文件时不必逐次写盘。
func (p *KernelPlugin) changeStorage(abs string, tree bool, change func() error, settle func(err error)) error {
	finishWrite, err := p.beginStorageWrite()
	if err != nil {
		return err
	}

	// 部分文件系统不区分大小写，统一按小写比较；区分大小写时只是多等待仅大小写不同的路径。
	root, key := strings.ToLower(p.storageDir), strings.ToLower(abs)
	var preceding []<-chan struct{}

	p.storageChangesMu.Lock()
	defer p.storageChangesMu.Unlock()
	if latest := p.storageChanges[key]; !tree && latest != nil && latest.replaceable && latest.abs == abs {
		latest.change = change
		latest.settles = append(latest.settles, settle)
		finishWrite()
		return nil
	}
	for path := key; len(path) > len(root); path = filepath.Dir(path) {
		if earlier, ok := p.storageChanges[path]; ok {
			preceding = append(preceding, earlier.finished)
		}
	}
	if tree {
		for path, earlier := range p.storageChanges {
			if strings.HasPrefix(path, key+string(filepath.Separator)) {
				earlier.replaceable = false // 之后的写入必须在本次修改之后执行，不能提前到先前的写入中
				preceding = append(preceding, earlier.finished)
			}
		}
	}
	if p.storageChanges == nil {
		p.storageChanges = map[string]*storageChange{}
	}
	current := &storageChange{abs: abs, change: change, settles: []func(err error){settle}, replaceable: !tree, finished: make(chan struct{})}
	p.storageChanges[key] = current

	go func() {
		defer finishWrite()
		for _, earlier := range preceding {
			<-earlier
		}
		p.storageChangesMu.Lock()
		current.replaceable = false
		p.storageChangesMu.Unlock()

		err := runStorageChange(current.change)
		for _, settle := range current.settles {
			settle(err)
		}

		p.storageChangesMu.Lock()
		if p.storageChanges[key] == current {
			delete(p.storageChanges, key)
		}
		p.storageChangesMu.Unlock()
		close(current.finished)
	}()
	return nil
}

func runStorageChange(change func() error) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("panic during storage change: %v", r)
		}
	}()
	return change()
}

// writeStorageFile 原子写入存储文件，按需创建上级目录。不使用 filelock.WriteFile：它将“拒绝访问”与“文件被占用”视为致命错误并
// 退出内核，而插件给出的路径可能是目录、只读文件或正被其他程序占用的文件，这些错误只应交给插件处理。
func writeStorageFile(abs string, data []byte) error {
	if info, err := os.Lstat(abs); err == nil && info.IsDir() {
		return fmt.Errorf("failed to write file: [%s] is a directory", filepath.Base(abs))
	}
	if err := os.MkdirAll(filepath.Dir(abs), 0755); err != nil {
		return fmt.Errorf("failed to make directory: %w", err)
	}
	filelock.Lock(abs)
	defer filelock.Unlock(abs)
	if err := replaceStorageFile(abs, data); err != nil {
		return fmt.Errorf("failed to write file: %w", err)
	}
	return nil
}

// replaceStorageFile 与 gulu.File.WriteFileSafer 一样先写入同目录的临时文件再重命名，但失败时删除临时文件：插件可以反复重试，
// 遗留的临时文件会不断累积。临时文件的名称不包含原文件名，以免原文件名较长时超出文件系统的长度限制。
func replaceStorageFile(abs string, data []byte) (err error) {
	temp, err := os.CreateTemp(filepath.Dir(abs), ".storage-*.tmp")
	if err != nil {
		return
	}
	defer func() {
		if err != nil {
			temp.Close()
			os.Remove(temp.Name())
		}
	}()
	if _, err = temp.Write(data); err != nil {
		return
	}
	if err = temp.Sync(); err != nil {
		return
	}
	if err = temp.Close(); err != nil {
		return
	}
	if err = os.Chmod(temp.Name(), 0644); err != nil {
		return
	}
	for attempt := 1; ; attempt++ {
		// Windows 上目标文件可能正被杀毒或索引程序短暂占用。
		if err = os.Rename(temp.Name(), abs); err == nil || attempt == 3 {
			return
		}
		time.Sleep(200 * time.Millisecond)
	}
}

// readStorageFile 读取存储文件，出错时只返回错误而不退出内核，原因同 writeStorageFile。
func readStorageFile(abs string) ([]byte, error) {
	filelock.Lock(abs)
	defer filelock.Unlock(abs)
	return os.ReadFile(abs)
}
