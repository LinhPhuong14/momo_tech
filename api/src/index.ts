import { bootstrap } from './bootstrap';

const { cfg, log, app, deps } = bootstrap();

app.listen(cfg.PORT, () => {
  log.info(
    { port: cfg.PORT, dataSource: cfg.DATA_SOURCE, llm: deps.llm.providerName, models: [deps.llm.modelFor('fast'), deps.llm.modelFor('smart')] },
    'api ready',
  );
});
