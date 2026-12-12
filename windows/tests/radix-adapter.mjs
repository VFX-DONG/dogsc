// Existing headless component harnesses replace React hooks with deterministic
// adapters. Leave third-party DOM/focus behavior to the browser interaction checks;
// expose primitive boundaries here so the application's callbacks remain testable.
export const radixAdapter = {
  name: "radix-component-boundaries",
  setup(builder) {
    builder.onResolve({ filter: /^radix-ui$/ }, () => ({ path: "radix-ui", namespace: "radix-adapter" }));
    builder.onLoad({ filter: /.*/, namespace: "radix-adapter" }, () => ({
      contents: `const primitive = name => new Proxy({}, { get: (_, part) => name + '.' + String(part) });
        export const Dialog = primitive('Dialog'), Select = primitive('Select'), Slider = primitive('Slider'),
          ToggleGroup = primitive('ToggleGroup'), Tabs = primitive('Tabs'), Switch = primitive('Switch'),
          Menubar = primitive('Menubar'), DropdownMenu = primitive('DropdownMenu'),
          Collapsible = primitive('Collapsible'), Popover = primitive('Popover'), ContextMenu = primitive('ContextMenu');`,
    }));
  },
};
