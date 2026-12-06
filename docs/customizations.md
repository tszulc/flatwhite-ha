# Dashboard customizations

These additions extend Flatwhite without requiring a particular integration. Entity IDs below are examples; use the entities from your Home Assistant instance.

## Pi-hole and router telemetry

Add this to a Flatwhite Home card, or use the same options on a standalone `custom:flatwhite-network-card`:

```yaml
network:
  pi_hole:
    switch: switch.pi_hole
    queries: sensor.pi_hole_dns_queries
    blocked_percentage: sensor.pi_hole_ads_percentage_blocked
    clients: sensor.pi_hole_seen_clients
  connected_devices: sensor.router_devices_connected
```

Without Speedtest, the three counters show DNS queries, blocked percentage and Pi-hole clients. Missing readings stay unavailable. The router count is not an internet connectivity check. Pause uses Pi-hole's disable action with a five-minute duration; disconnected or unavailable controls are disabled. Existing Ping, Speedtest, Technitium and Tailscale options continue to work.
