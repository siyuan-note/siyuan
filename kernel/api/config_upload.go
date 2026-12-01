// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	archivezip "archive/zip"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"path/filepath"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
)

const maxConfigUploadBytes = 32 << 20

func limitConfigUpload[Data any](c *gin.Context) *apicontract.Response[Data] {
	const limit = maxConfigUploadBytes + 1<<20
	if c.Request.ContentLength > limit {
		ret := apicontract.Failure[Data](-1, "request body is too large")
		return &ret
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)
	return nil
}

func readConfigData(r io.Reader, limit int64) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(r, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, errors.New("configuration file is too large")
	}
	return data, nil
}

// 配置导出包只含一个文件，直接从上传的文件句柄读取，无需解压到工作空间。
func readConfigPackage(f *multipart.FileHeader) ([]byte, error) {
	if f.Size > maxConfigUploadBytes {
		return nil, errors.New("configuration file is too large")
	}
	src, err := f.Open()
	if err != nil {
		return nil, err
	}
	defer src.Close()
	switch strings.ToLower(filepath.Ext(f.Filename)) {
	case ".json":
		return readConfigData(src, maxConfigUploadBytes)
	case ".zip":
		archive, err := archivezip.NewReader(src, f.Size)
		if err != nil {
			return nil, err
		}
		if len(archive.File) != 1 {
			return nil, errors.New("invalid configuration package")
		}
		entry := archive.File[0]
		name := filepath.Clean(filepath.FromSlash(strings.ReplaceAll(entry.Name, "\\", "/")))
		if !filepath.IsLocal(name) || filepath.Base(name) != name || !entry.Mode().IsRegular() || entry.UncompressedSize64 > maxConfigUploadBytes {
			return nil, errors.New("invalid configuration package")
		}
		member, err := entry.Open()
		if err != nil {
			return nil, err
		}
		defer member.Close()
		return readConfigData(member, maxConfigUploadBytes)
	default:
		return nil, errors.New("invalid configuration package")
	}
}
