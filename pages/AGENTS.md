# DuoNest routes

- Use the current layout, Ionic components and composables for page behavior. Put shared UI in `components/` and shared state in the owning composable.
- Follow [Design](../docs/architecture/DESIGN.md). Check loading, empty and error states, keyboard focus, touch targets and narrow viewports.
- Trace changes to authenticated data through the client bridge or Firestore rules. For native differences include safe areas, application lifecycle and foreground/background behavior in verification.
