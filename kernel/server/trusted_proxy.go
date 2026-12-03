// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package server

import (
	"fmt"
	"net/netip"
	"strings"

	"github.com/gin-gonic/gin"
)

func configureTrustedProxies(engine *gin.Engine, addresses string) error {
	proxies := []string{"127.0.0.1", "::1"}
	if addresses = strings.TrimSpace(addresses); addresses != "" {
		for address := range strings.SplitSeq(addresses, ",") {
			address = strings.TrimSpace(address)
			ip, err := netip.ParseAddr(address)
			ip = ip.Unmap()
			if err != nil || ip.Zone() != "" || ip.IsUnspecified() || ip.IsMulticast() {
				return fmt.Errorf("SIYUAN_TRUSTED_PROXY_IPS requires a comma-separated list of proxy IP addresses: %q", address)
			}
			proxies = append(proxies, ip.String())
		}
	}
	if err := engine.SetTrustedProxies(proxies); err != nil {
		return err
	}
	engine.ForwardedByClientIP = true
	engine.RemoteIPHeaders = []string{"X-Forwarded-For"}
	return nil
}
