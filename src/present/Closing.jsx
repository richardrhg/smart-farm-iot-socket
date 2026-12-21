import { useEffect, useRef, useState } from 'react';
import { drawField } from './field.js';

function Field({ rain }) {
  const canvas = useRef(null);
  useEffect(() => {
    const paint = drawField(canvas.current, rain);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      paint(4);
      return;
    }
    // Keep the same stop-motion cadence as the opening, then hold the last frame.
    let frame = 0;
    paint(0);
    const timer = setInterval(() => {
      paint(++frame / 12);
      if (frame === 60) clearInterval(timer);
    }, 1000 / 12);
    return () => clearInterval(timer);
  }, [rain]);
  return (
    <canvas
      ref={canvas}
      width="1600"
      height="900"
      aria-label={rain ? '農夫走進田裡，疏通水溝' : '農夫走進田裡，為作物澆水'}
    />
  );
}

export default function Closing({ count, winner, title }) {
  const [scene, setScene] = useState('count');
  useEffect(() => {
    const quote = setTimeout(() => setScene('quote'), 2400);
    const field = setTimeout(() => setScene('field'), 5500);
    return () => {
      clearTimeout(quote);
      clearTimeout(field);
    };
  }, []);
  return (
    <section className={'pr-full pr-closing ' + scene} aria-live="polite">
      {scene === 'count' && (
        <div className="pr-total">
          <p>大家一共點了</p>
          <strong>{count.toLocaleString('zh-TW')}</strong> 次
        </div>
      )}
      {scene === 'quote' && <h1>{title}</h1>}
      {scene === 'field' && <Field rain={winner === 'rain'} />}
    </section>
  );
}
