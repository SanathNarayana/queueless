
"use client";

import { useState } from "react";

export default function Home() {
  const [waiting, setWaiting] = useState(0);

  function joinQueue() {
    setWaiting(waiting + 1);
  }

  function leaveQueue() {
    if (waiting > 0) {
      setWaiting(waiting - 1);
    }
  }

  return (
    <main>
      <h1>QueueLess</h1>
      <p>{waiting} people waiting</p>
      <button onClick={joinQueue}>
        Join Queue
      </button>
      <button onClick={leaveQueue}>
        Leave Queue
      </button>
    </main>
  );
}
