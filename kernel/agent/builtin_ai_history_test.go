// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package agent

import (
	"testing"

	"github.com/sashabaranov/go-openai"
)

func TestBuiltinAIImagesMustMatchRequestOrAuthorizedToolResult(t *testing.T) {
	first := AgentAttachment{Type: "image", MIMEType: "image/png", Data: []byte("original")}
	replacement := AgentAttachment{Type: "image", MIMEType: "image/png", Data: []byte("changed")}
	history := BuiltinAIHistory{latestImages: []AgentAttachment{first}}
	history.BindImages()
	original, _ := buildAttachmentMessage([]AgentAttachment{first})
	changed, _ := buildAttachmentMessage([]AgentAttachment{replacement})
	if !history.AllowsImages([]openai.ChatCompletionMessage{original}) {
		t.Fatal("request image was refused")
	}
	if history.AllowsImages([]openai.ChatCompletionMessage{changed}) {
		t.Fatal("an image replaced during the request was allowed")
	}
	history.allowToolImages([]AgentAttachment{replacement})
	if !history.AllowsImages([]openai.ChatCompletionMessage{changed}) {
		t.Fatal("authorized tool image did not become available to the common Agent loop")
	}
}
