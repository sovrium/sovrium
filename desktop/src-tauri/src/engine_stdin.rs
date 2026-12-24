// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The engine's stdin, written by a thread of its own (ADR-115 D4).
//!
//! # Why a thread
//!
//! A write to a pipe blocks once the pipe's buffer is full, and the buffer
//! fills when the process at the other end stops reading. An engine that keeps
//! sending requests but no longer reads its stdin would then hold whoever
//! writes the reply. Before this module that was a caller holding the
//! supervisor lock, so the whole shell froze: the window, the tray, and
//! `stop()`, the one way out.
//!
//! Now every frame goes into a bounded queue that a writer thread empties in
//! order. Queuing never blocks. A full queue means the engine has left
//! [`QUEUE_FRAMES`] frames unread, which a working engine never does (it reads
//! its stdin continuously, and the shell sends at most a few frames a second):
//! the channel is then treated as dead. Nothing more is written to that engine,
//! and its requests fail on the engine's side, `computer_unavailable` after its
//! own 10-second wait, as they would if the desktop app were gone.
//!
//! The thread holds the writing end only while it writes one frame. `stop()`
//! never waits for it: see `sidecar::terminate`.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender, TrySendError};
use std::sync::Arc;

/// How many frames may wait for the engine to read them. A frame is a reply
/// (at most `computer_host::MAX_IN_FLIGHT` in hand at once), a `grants` set
/// (one per change the person makes) or the greeting: 64 is many times what a
/// reading engine ever leaves queued.
pub const QUEUE_FRAMES: usize = 64;

/// What became of a frame handed to [`EngineStdin::send`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sent {
    /// Queued; the writer thread writes it after the frames before it.
    Queued,
    /// The queue was full: the engine stopped reading. The channel is dead
    /// from now on; this frame and every later one are dropped.
    Full,
    /// The channel was already dead (full before, a write failed, or the
    /// writer is gone): the frame is dropped.
    Dead,
}

/// One spawn's stdin queue. Dropping it ends the writer thread once the frame
/// it is writing, if any, is written.
#[derive(Debug)]
pub struct EngineStdin {
    frames: SyncSender<Vec<u8>>,
    dead: Arc<AtomicBool>,
}

impl EngineStdin {
    /// Start the writer thread over `write`, which writes one whole frame and
    /// answers whether it could. `write` is called on that thread only, one
    /// frame at a time, in the order the frames were sent.
    pub fn start(mut write: impl FnMut(&[u8]) -> bool + Send + 'static) -> Self {
        Self::start_with_capacity(QUEUE_FRAMES, move |frame| write(frame))
    }

    fn start_with_capacity(
        capacity: usize,
        mut write: impl FnMut(&[u8]) -> bool + Send + 'static,
    ) -> Self {
        let (frames, queue) = sync_channel::<Vec<u8>>(capacity);
        let dead = Arc::new(AtomicBool::new(false));
        let dead_for_writer = Arc::clone(&dead);
        let spawned = std::thread::Builder::new()
            .name("engine-stdin".into())
            .spawn(move || {
                for frame in queue {
                    if dead_for_writer.load(Ordering::SeqCst) {
                        break;
                    }
                    if !write(&frame) {
                        dead_for_writer.store(true, Ordering::SeqCst);
                        break;
                    }
                }
            });
        if spawned.is_err() {
            // No thread, no writer: every frame is dropped, as for a dead
            // channel, rather than written on the caller's thread.
            dead.store(true, Ordering::SeqCst);
        }
        Self { frames, dead }
    }

    /// Queue one frame, never waiting. See [`Sent`].
    pub fn send(&self, frame: Vec<u8>) -> Sent {
        if self.dead.load(Ordering::SeqCst) {
            return Sent::Dead;
        }
        match self.frames.try_send(frame) {
            Ok(()) => Sent::Queued,
            Err(TrySendError::Full(_)) => {
                self.dead.store(true, Ordering::SeqCst);
                Sent::Full
            }
            Err(TrySendError::Disconnected(_)) => {
                self.dead.store(true, Ordering::SeqCst);
                Sent::Dead
            }
        }
    }

    /// Whether nothing more will be written to this engine.
    pub fn is_dead(&self) -> bool {
        self.dead.load(Ordering::SeqCst)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{channel, Receiver};
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    /// What [`gated`] hands a test: the writer, the frames it wrote, and the
    /// gate that lets one more frame through.
    type Gated = (
        Box<dyn FnMut(&[u8]) -> bool + Send>,
        Arc<Mutex<Vec<Vec<u8>>>>,
        std::sync::mpsc::Sender<()>,
    );

    /// A writer that records each frame and blocks while `gate` holds no
    /// token: an engine that stops reading its stdin.
    fn gated() -> Gated {
        let written = Arc::new(Mutex::new(Vec::new()));
        let (open, gate): (std::sync::mpsc::Sender<()>, Receiver<()>) = channel();
        let sink = Arc::clone(&written);
        let write = move |frame: &[u8]| {
            if gate.recv().is_err() {
                return false;
            }
            sink.lock().unwrap().push(frame.to_vec());
            true
        };
        (Box::new(write), written, open)
    }

    fn wait_until(what: impl Fn() -> bool) -> bool {
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            if what() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        what()
    }

    #[test]
    fn frames_are_written_in_the_order_they_were_sent() {
        let (write, written, open) = gated();
        let stdin = EngineStdin::start_with_capacity(8, write);
        for n in 0..5u8 {
            assert_eq!(stdin.send(vec![n]), Sent::Queued);
            open.send(()).unwrap();
        }
        assert!(wait_until(|| written.lock().unwrap().len() == 5));
        let got: Vec<u8> = written.lock().unwrap().iter().map(|f| f[0]).collect();
        assert_eq!(got, vec![0, 1, 2, 3, 4]);
    }

    #[test]
    fn an_engine_that_stops_reading_never_blocks_the_sender_and_ends_the_channel() {
        let (write, written, _open) = gated();
        let stdin = EngineStdin::start_with_capacity(4, write);
        let started = Instant::now();
        // One frame is taken by the writer, which then blocks on the gate;
        // four more fill the queue; the next finds it full.
        let mut outcomes = Vec::new();
        for n in 0..10u8 {
            outcomes.push(stdin.send(vec![n]));
        }
        assert!(
            started.elapsed() < Duration::from_secs(1),
            "queuing must never wait for the engine"
        );
        let full_at = outcomes
            .iter()
            .position(|o| *o == Sent::Full)
            .expect("a full queue");
        assert!((4..=5).contains(&full_at), "{outcomes:?}");
        assert!(
            outcomes[full_at + 1..].iter().all(|o| *o == Sent::Dead),
            "{outcomes:?}"
        );
        assert!(stdin.is_dead());
        assert!(written.lock().unwrap().is_empty());
    }

    #[test]
    fn a_dead_channel_writes_nothing_more_even_when_the_engine_reads_again() {
        let (write, written, open) = gated();
        let stdin = EngineStdin::start_with_capacity(2, write);
        while stdin.send(vec![1]) == Sent::Queued {}
        assert!(stdin.is_dead());
        // The engine reads again: the frame in hand is written, nothing after.
        for _ in 0..10 {
            let _ = open.send(());
        }
        std::thread::sleep(Duration::from_millis(50));
        assert!(
            written.lock().unwrap().len() <= 1,
            "{:?}",
            written.lock().unwrap()
        );
        assert_eq!(stdin.send(vec![2]), Sent::Dead);
    }

    #[test]
    fn a_failed_write_ends_the_channel() {
        let stdin = EngineStdin::start_with_capacity(4, |_| false);
        assert_eq!(stdin.send(vec![1]), Sent::Queued);
        assert!(wait_until(|| stdin.is_dead()));
        assert_eq!(stdin.send(vec![2]), Sent::Dead);
    }

    #[test]
    fn dropping_the_queue_ends_the_writer_thread() {
        let (done_tx, done_rx) = channel::<()>();
        let stdin = EngineStdin::start_with_capacity(4, move |_| {
            let _ = done_tx.send(());
            true
        });
        drop(stdin);
        // The writer's closure, and the sender it holds, are dropped with the
        // thread: the receiver then sees the end.
        assert!(done_rx.recv_timeout(Duration::from_secs(5)).is_err());
    }
}
