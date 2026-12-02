use std::{cell::Cell, sync::Mutex};

use gtk::{gdk, glib::Propagation, prelude::*};
use serde::Deserialize;
use tauri::{Manager, WebviewWindow};

#[derive(Deserialize)]
pub struct MapBounds {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
}

#[derive(Default)]
pub struct MapInput(Mutex<Option<MapBounds>>);

#[tauri::command]
pub fn set_map_bounds(input: tauri::State<'_, MapInput>, bounds: Option<MapBounds>) {
    if let Ok(mut current) = input.0.lock() {
        *current = bounds;
    }
}

pub fn connect(window: WebviewWindow) -> tauri::Result<()> {
    let handle = window.clone();
    window.with_webview(move |webview| {
        let view = webview.inner();
        let last_scale = Cell::new(None);
        view.add_events(gdk::EventMask::TOUCHPAD_GESTURE_MASK);
        view.connect_event(move |_, event| {
            let Some(pinch) = event.downcast_ref::<gdk::EventTouchpadPinch>() else {
                return Propagation::Proceed;
            };
            let (x, y) = pinch.position();
            let input = handle.state::<MapInput>();
            let phase = i32::from(pinch.as_ref().phase);
            match phase {
                gdk::ffi::GDK_TOUCHPAD_GESTURE_PHASE_BEGIN => {
                    let over_map = input.0.lock().is_ok_and(|bounds| {
                        bounds.as_ref().is_some_and(|b| {
                            x >= b.left && x < b.right && y >= b.top && y < b.bottom
                        })
                    });
                    last_scale.set(over_map.then_some(1.0));
                    over_map.into()
                }
                gdk::ffi::GDK_TOUCHPAD_GESTURE_PHASE_UPDATE => {
                    let Some(previous) = last_scale.get() else {
                        return Propagation::Proceed;
                    };
                    let scale = pinch.scale();
                    let factor = scale / previous;
                    if x.is_finite() && y.is_finite() && factor.is_finite() && factor > 0.0 {
                        last_scale.set(Some(scale));
                        let _ = handle.eval(format!(
                            "window.dispatchEvent(new CustomEvent('map-touchpad-pinch', {{detail: {{x: {x}, y: {y}, factor: {factor}}}}}));"
                        ));
                    }
                    Propagation::Stop
                }
                _ => last_scale.replace(None).is_some().into(),
            }
        });
    })
}
