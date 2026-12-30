# W6-02 Observability — Redis Distributed Alert Coordination

## Delivery Guarantees

### What is guaranteed
- **At-most-once notification per state transition per claim window**: Only one instance acquires the notification claim (via Redis `SET NX EX`) and sends the notification. Other instances skip notification for that evaluation cycle.
- **Claim expiration recovery**: Claims expire after 30 seconds. If the claiming instance crashes, another instance can acquire the claim after expiry.
- **Stale claim protection**: `releaseClaim` only releases if the claim ID matches, preventing stale owners from releasing newer claims.
- **Tracker state persistence**: Alert tracker state is persisted to Redis with 7-day TTL. State survives process restarts.
- **Restart transition reconstruction**: Persisted firing/recovering trackers rebuild the prior transition snapshot on startup, so an already-active alert is not re-notified merely because the process restarted.
- **Backward compatibility**: Both old (direct hash fields) and new (JSON in `data` field) tracker formats are readable.

### What is NOT guaranteed
- **Exactly-once external delivery**: Webhook delivery is at-most-once per claim window. If the receiving endpoint fails or the claiming process crashes after delivery but before state persistence, the notification may be retried on the next evaluation cycle (at-least-once for retried transitions).
- **Global ordering**: Notifications from different alert rules may arrive in any order across instances.
- **Atomic read-modify-write**: Tracker state updates use atomic Lua script for the write, but the read-evaluate-notify cycle is not fully atomic. Two instances may read the same state, but only one sends the notification (via claim).

### Failure modes
- **Redis unavailable**: `tryClaim` returns `true` (fail-open) to preserve availability. Notifications may be duplicated across instances.
- **Claim acquisition failure**: Logged but does not interrupt alert evaluation.
- **Notification delivery failure**: The notifier catches delivery failures and does not crash the process. A notifier exception releases the matching claim; a handled delivery result retains the claim window to prevent duplicate concurrent sends.
- **Process crash during notification**: The claim expires after 30 seconds, allowing recovery on the next evaluation cycle.

### Claim lifecycle
1. Instance evaluates alert rules and detects a state transition (firing/recovering)
2. Instance attempts to acquire a claim via `SET NX EX` (atomic)
3. If claim acquired, instance sends notification
4. A successful/handled delivery retains the claim until the 30-second TTL; an exception releases only the matching claim
5. If instance crashes, claim expires after 30 seconds
6. Another instance can acquire the expired claim on the next cycle
