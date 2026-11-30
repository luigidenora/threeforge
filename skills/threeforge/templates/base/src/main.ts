import { bootstrap } from './bootstrap';

async function main(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#app');

  if (canvas === null) throw new Error('index.html must contain <canvas id="app">.');

  const app = await bootstrap(canvas);

  import.meta.hot?.dispose(() => {
    app.dispose();
  });
}

main().catch((error: unknown) => {
  console.error(error);
});
