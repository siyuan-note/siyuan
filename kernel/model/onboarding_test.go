// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"testing"

	"github.com/siyuan-note/siyuan/kernel/conf"
)

func TestPrepareWorkspaceOnboardingProfile(t *testing.T) {
	for _, tc := range []struct {
		name            string
		readOnly, saved bool
		notebooks       int
		active, want    string
	}{
		{"new workspace", false, false, 0, "full", "simple"},
		{"existing workspace", false, true, 0, "full", "full"},
		{"custom profile", false, true, 0, "custom", "custom"},
		{"read-only", true, false, 0, "full", "full"},
		{"existing notebooks", false, false, 1, "full", "full"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := NewAppConf()
			c.Onboarding.Store(&conf.Onboarding{ChooseAppearance: tc.saved})
			c.Appearance.Store(conf.NewAppearance())
			profiles := c.Appearance.Load().EntryVisibility
			profiles.Active = tc.active
			prepareWorkspaceOnboarding(c, tc.readOnly, tc.notebooks, tc.saved)
			if got := c.Appearance.Load().EntryVisibility; got.Active != tc.want || (tc.saved && got != profiles) {
				t.Fatalf("unexpected entry visibility: %+v", got)
			}
			if !tc.saved && !tc.readOnly && tc.notebooks == 0 {
				profiles = c.Appearance.Load().EntryVisibility
				profiles.Active = conf.EntryVisibilityProfileFull
				prepareWorkspaceOnboarding(c, false, 0, true)
				if c.Appearance.Load().EntryVisibility.Active != conf.EntryVisibilityProfileFull {
					t.Fatal("reopening the workspace lost the selected profile")
				}
			}
		})
	}
}

func TestPrepareOnboardingForEmptyWorkspace(t *testing.T) {
	tests := []struct {
		name             string
		onboarding       *conf.Onboarding
		readOnly         bool
		notebooks        int
		chooseAppearance bool
		wantChange       bool
		want             *conf.Onboarding
	}{
		{
			name: "empty workspace resets onboarding",
			onboarding: &conf.Onboarding{
				ChooseAppearance: true,
				State:            conf.OnboardingCompleted,
				Dismissed:        true,
				NotebookID:       "removed-notebook",
				DocumentID:       "removed-document",
			},
			wantChange: true,
			want:       &conf.Onboarding{State: conf.OnboardingPending, NewUser: true},
		},
		{
			name:             "new blank workspace offers an appearance choice",
			onboarding:       &conf.Onboarding{State: conf.OnboardingCompleted},
			chooseAppearance: true,
			wantChange:       true,
			want:             &conf.Onboarding{State: conf.OnboardingPending, NewUser: true, ChooseAppearance: true},
		},
		{
			name:             "read-only workspace remains unchanged",
			onboarding:       &conf.Onboarding{State: conf.OnboardingCompleted, Dismissed: true},
			readOnly:         true,
			chooseAppearance: true,
			want:             &conf.Onboarding{State: conf.OnboardingCompleted, Dismissed: true},
		},
		{
			name:             "workspace with notebook remains unchanged",
			onboarding:       &conf.Onboarding{State: conf.OnboardingCompleted, Dismissed: true},
			notebooks:        1,
			chooseAppearance: true,
			want:             &conf.Onboarding{State: conf.OnboardingCompleted, Dismissed: true},
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := prepareOnboardingForEmptyWorkspace(test.onboarding, test.readOnly, test.notebooks, test.chooseAppearance); got != test.wantChange {
				t.Fatalf("prepareOnboardingForEmptyWorkspace() = %v, want %v", got, test.wantChange)
			}
			if *test.onboarding != *test.want {
				t.Fatalf("onboarding = %+v, want %+v", test.onboarding, test.want)
			}
		})
	}
}

func TestReconcileOnboarding(t *testing.T) {
	tests := []struct {
		name           string
		onboarding     *conf.Onboarding
		boxes          []*Box
		documentExists bool
		wantChange     bool
		want           *conf.Onboarding
	}{
		{
			name: "completed onboarding remains unchanged when its data exists",
			onboarding: &conf.Onboarding{
				State:      conf.OnboardingCompleted,
				NewUser:    true,
				NotebookID: "notebook",
				DocumentID: "document",
			},
			boxes:          []*Box{{ID: "notebook"}},
			documentExists: true,
			want: &conf.Onboarding{
				State:      conf.OnboardingCompleted,
				NewUser:    true,
				NotebookID: "notebook",
				DocumentID: "document",
			},
		},
		{
			name: "missing onboarding document is recreated",
			onboarding: &conf.Onboarding{
				State:      conf.OnboardingCompleted,
				NewUser:    true,
				NotebookID: "notebook",
				DocumentID: "removed-document",
			},
			boxes:      []*Box{{ID: "notebook"}},
			wantChange: true,
			want: &conf.Onboarding{
				State:      conf.OnboardingNotebookCreated,
				NewUser:    true,
				NotebookID: "notebook",
			},
		},
		{
			name: "dismissed onboarding remains unchanged",
			onboarding: &conf.Onboarding{
				State:      conf.OnboardingCompleted,
				NewUser:    true,
				Dismissed:  true,
				NotebookID: "removed-notebook",
				DocumentID: "removed-document",
			},
			want: &conf.Onboarding{
				State:      conf.OnboardingCompleted,
				NewUser:    true,
				Dismissed:  true,
				NotebookID: "removed-notebook",
				DocumentID: "removed-document",
			},
		},
		{
			name: "missing onboarding notebook does not replace existing data",
			onboarding: &conf.Onboarding{
				State:      conf.OnboardingCompleted,
				NewUser:    true,
				NotebookID: "removed-notebook",
				DocumentID: "removed-document",
			},
			boxes:      []*Box{{ID: "existing-notebook"}},
			wantChange: true,
			want:       &conf.Onboarding{State: conf.OnboardingCompleted},
		},
		{
			name: "missing onboarding notebook resets undismissed empty workspace",
			onboarding: &conf.Onboarding{
				State:      conf.OnboardingCompleted,
				NewUser:    true,
				NotebookID: "removed-notebook",
				DocumentID: "removed-document",
			},
			wantChange: true,
			want:       &conf.Onboarding{State: conf.OnboardingPending, NewUser: true},
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := reconcileOnboarding(test.onboarding, test.boxes, test.documentExists); got != test.wantChange {
				t.Fatalf("reconcileOnboarding() = %v, want %v", got, test.wantChange)
			}
			if *test.onboarding != *test.want {
				t.Fatalf("onboarding = %+v, want %+v", test.onboarding, test.want)
			}
		})
	}
}
