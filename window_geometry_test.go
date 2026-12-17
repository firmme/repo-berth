package main

import (
	"github.com/wailsapp/wails/v3/pkg/application"
	"testing"
)

func TestRecoverStripBounds(t *testing.T) {
	type rect = application.Rect
	for _, tt := range []struct {
		name                string
		current, work, want rect
		changed             bool
	}{
		{"horizontal strip moved inside monitor", rect{X: 1920, Y: 1050, Width: 1120, Height: 28}, rect{X: 1920, Width: 1280, Height: 720}, rect{X: 1920, Y: 80, Width: 1120, Height: 640}, true},
		{"vertical strip on narrow remote display", rect{X: -500, Width: 24, Height: 680}, rect{X: -800, Width: 800, Height: 560}, rect{X: -800, Width: 800, Height: 560}, true},
		{"normal snap unchanged", rect{Width: 440, Height: 600}, rect{Width: 880, Height: 600}, rect{Width: 440, Height: 600}, false},
		{"transient unavailable display unchanged", rect{Width: 900, Height: 24}, rect{}, rect{Width: 900, Height: 24}, false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			got, changed := recoverStripBounds(tt.current, tt.work)
			if got != tt.want || changed != tt.changed {
				t.Fatalf("got %+v, %v; want %+v, %v", got, changed, tt.want, tt.changed)
			}
		})
	}
}
