package main

import (
	"runtime"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// Programmatic Windows DPI/display changes use SetWindowPos, which does not
// enforce minimum tracking size. Repair only unusable strips, not normal snaps.
func recoverStripBounds(current, work application.Rect) (application.Rect, bool) {
	const strip = 240
	if work.Width < strip || work.Height < strip || (current.Width >= strip && current.Height >= strip) {
		return current, false
	}
	w, h := min(work.Width, max(900, current.Width)), min(work.Height, max(640, current.Height))
	return application.Rect{
		X:     min(max(current.X, work.X), work.X+work.Width-w),
		Y:     min(max(current.Y, work.Y), work.Y+work.Height-h),
		Width: w, Height: h,
	}, true
}

func protectMainWindowGeometry(window *application.WebviewWindow) {
	if runtime.GOOS != "windows" {
		return
	}
	var mu sync.Mutex
	var timer *time.Timer
	var generation uint64
	var stopped, attempted bool
	schedule := func(*application.WindowEvent) {
		mu.Lock()
		defer mu.Unlock()
		if stopped {
			return
		}
		generation++
		token := generation
		if timer != nil {
			timer.Stop()
		}
		timer = time.AfterFunc(300*time.Millisecond, func() {
			if !window.IsVisible() || window.IsMinimised() || window.IsMaximised() || window.IsFullscreen() {
				return
			}
			current := window.Bounds()
			screen, err := window.GetScreen()
			if err != nil || screen == nil {
				return
			}
			bounds, collapsed := recoverStripBounds(current, screen.WorkArea)
			mu.Lock()
			if stopped || token != generation {
				mu.Unlock()
				return
			}
			if !collapsed {
				attempted = false
				mu.Unlock()
				return
			}
			if attempted {
				mu.Unlock()
				return
			}
			attempted = true
			mu.Unlock()
			// Do not turn a concurrent normal native restore into an automatic resize.
			if window.IsVisible() && !window.IsMinimised() && !window.IsMaximised() && !window.IsFullscreen() && window.Bounds() == current {
				window.SetBounds(bounds)
			}
		})
	}
	window.OnWindowEvent(events.Common.WindowDidResize, schedule)
	window.OnWindowEvent(events.Common.WindowDPIChanged, schedule)
	window.OnWindowEvent(events.Windows.WindowUnMinimise, schedule)
	window.OnWindowEvent(events.Common.WindowFocus, schedule)
	window.OnWindowEvent(events.Common.WindowClosing, func(*application.WindowEvent) {
		mu.Lock()
		defer mu.Unlock()
		stopped = true
		if timer != nil {
			timer.Stop()
		}
	})
}
