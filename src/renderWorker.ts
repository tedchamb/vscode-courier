import { parentPort, workerData } from 'worker_threads';
import { render } from './render';

parentPort!.postMessage(render(workerData));
