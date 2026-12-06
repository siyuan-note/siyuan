// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package agent

import (
	"testing"

	"github.com/sashabaranov/go-openai"
)

func TestBuiltinAIImagesMustMatchPreviewOrAuthorizedToolResult(t *testing.T) {
	first := AgentAttachment{Type: "image", MIMEType: "image/png", Data: []byte("original")}
	replacement := AgentAttachment{Type: "image", MIMEType: "image/png", Data: []byte("changed")}
	history := BuiltinAIHistory{latestImages: []AgentAttachment{first}}
	history.BindImages()
	if !history.IncludesAttachments {
		t.Fatal("preview omitted its image scope")
	}
	original, _ := buildAttachmentMessage([]AgentAttachment{first})
	changed, _ := buildAttachmentMessage([]AgentAttachment{replacement})
	if !history.AllowsImages([]openai.ChatCompletionMessage{original}) {
		t.Fatal("previewed image was refused")
	}
	if history.AllowsImages([]openai.ChatCompletionMessage{changed}) {
		t.Fatal("an image changed after preview was allowed")
	}
	revised := BuiltinAIHistory{latestImages: []AgentAttachment{replacement}}
	revised.BindImages()
	if revised.ImageDigest == history.ImageDigest {
		t.Fatal("replacing attachment bytes did not change the prepared material digest")
	}
	history.allowToolImages([]AgentAttachment{replacement})
	if !history.AllowsImages([]openai.ChatCompletionMessage{changed}) {
		t.Fatal("authorized tool image did not become available to the common Agent loop")
	}
}
