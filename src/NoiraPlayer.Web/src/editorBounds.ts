// Share viewport fractions with the XAML host regardless of Xbox UI scaling.
export function editorBounds(input: HTMLInputElement) {
  const { left, top, width, height } = input.getBoundingClientRect();
  return {
    x: Math.round(left * 10000 / window.innerWidth),
    y: Math.round(top * 10000 / window.innerHeight),
    width: Math.round(width * 10000 / window.innerWidth),
    height: Math.round(height * 10000 / window.innerHeight),
    placeholder: input.placeholder,
  };
}
