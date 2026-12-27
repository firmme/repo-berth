package main

import (
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"sync/atomic"
)

// Route caption buttons, Alt+F4 and native Quit through the same editor check.
// Until the renderer subscribes (including startup errors) closing remains native.
type closeGuard struct {
	ready    atomic.Bool
	approved atomic.Bool
	request  func()
}

func (g *closeGuard) allow() bool {
	if !g.ready.Load() || g.approved.Load() {
		return true
	}
	g.request()
	return false
}

func (g *closeGuard) attach(app *application.App, window *application.WebviewWindow) {
	g.request = func() { app.Event.Emit("editor:request-close", nil) }
	app.Event.On("editor:ready", func(*application.CustomEvent) { g.ready.Store(true) })
	app.Event.On("editor:close-approved", func(*application.CustomEvent) {
		if g.ready.Load() && g.approved.CompareAndSwap(false, true) {
			app.Quit()
		}
	})
	window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if !g.allow() {
			e.Cancel()
		}
	})
}
