import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type Ref } from 'react';
import { UiIcon } from './UiIcon';
import { PaperUnfold } from './PaperUnfold';
import { DeskLamp } from './DeskLamp';
import { LoadingProgress } from './LoadingProgress';
import { aboutLetterAssets } from '../lib/about-letter-assets';
import './about-letter.css';

type Props = {
  dialogRef: Ref<HTMLElement>;
  onClose: () => void;
  onFeedback?: () => void;
  night: boolean;
};

/** 原图笔迹先解码为透明图片，准备完毕后才挂载信纸、展开动画与右上角暖光台灯。 */
export function AboutLetter({ dialogRef, onClose, onFeedback, night }: Props) {
  const [assets, setAssets] = useState(aboutLetterAssets.peek);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [closing, setClosing] = useState(false);
  const [lampLit, setLampLit] = useState(true);
  const closeTimer = useRef<number | null>(null);
  const progress = useSyncExternalStore(aboutLetterAssets.subscribe, aboutLetterAssets.getProgress);

  useEffect(() => {
    return () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    };
  }, []);

  const requestClose = useCallback(() => {
    if (closing) return;
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!assets || reduceMotion) {
      onClose();
      return;
    }
    setClosing(true);
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      onClose();
    }, 260);
  }, [assets, closing, onClose]);

  useEffect(() => {
    let active = true;
    setFailed(false);
    void aboutLetterAssets.load().then(
      (ready) => {
        if (active) setAssets(ready);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    // 关闭弹窗不取消共用准备任务；完成后缓存供下次打开使用。
    return () => {
      active = false;
    };
  }, [attempt]);

  return (
    <div
      className={`about-letter-backdrop${night ? ' is-night' : ''}${lampLit ? ' is-lamp-lit' : ' is-lamp-off'}${closing ? ' is-closing' : ''}`}
      onClick={requestClose}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-title"
        aria-busy={!assets && !failed}
        tabIndex={-1}
        className="about-letter-dialog"
        onClick={(event) => {
          if (event.target === event.currentTarget) requestClose();
          event.stopPropagation();
        }}
      >
        <h2 id="about-title" className="about-letter-accessible">
          关于食光
        </h2>
        {onFeedback && (
          <button
            type="button"
            className="about-letter-feedback"
            aria-haspopup="dialog"
            disabled={closing}
            onClick={onFeedback}
          >
            <UiIcon name="message" size={16} /> 意见反馈
          </button>
        )}
        <button className="about-letter-close" onClick={requestClose} aria-label="关闭说明">
          <UiIcon name="close" size={20} />
        </button>
        <div className={`about-letter-sheet-position${assets ? '' : ' is-loading'}`}>
          {!assets ? (
            <div className="about-letter-loading" role={failed ? 'alert' : undefined}>
              {failed ? (
                <button
                  className="about-letter-retry"
                  onClick={(event) => {
                    event.currentTarget
                      .closest('[role="dialog"]')
                      ?.querySelector<HTMLButtonElement>('.about-letter-close')
                      ?.focus({ preventScroll: true });
                    setFailed(false);
                    setAttempt((value) => value + 1);
                  }}
                >
                  暂时无法加载，点击重试
                </button>
              ) : (
                <LoadingProgress kind="about" progress={progress} />
              )}
            </div>
          ) : (
            <div className="about-letter-unfold-stage">
              <PaperUnfold />
              <div className="about-letter-ambient-pool" aria-hidden="true" />
              <div className="about-letter-paper-wrap">
                <div className="about-letter-paper">
                  <div className="about-letter-texture" aria-hidden="true" />
                  <div className="about-letter-folds" aria-hidden="true" />
                  <div className="about-letter-wrinkles" aria-hidden="true" />
                  <div className="about-letter-light-pool" aria-hidden="true" />
                  <img
                    className="about-letter-handwriting"
                    src={assets.inkUrl}
                    width="644"
                    height="646"
                    alt="开发者写给使用者的一封手写信，讲述仙林食光的初衷、感谢参与资料收集的同学，并希望大家每天好好吃饭。保留原图的完整笔迹、日期和署名。"
                    draggable={false}
                  />
                  <div className="about-letter-beam-cone" aria-hidden="true" />
                  <div className="about-letter-grain" aria-hidden="true" />
                </div>
              </div>
              <DeskLamp lit={lampLit} onToggle={() => setLampLit((value) => !value)} />
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
