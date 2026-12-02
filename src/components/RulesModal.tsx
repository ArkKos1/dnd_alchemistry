import React from 'react';
import { X, Sun, Wind, Skull } from 'lucide-react';
import { MortarSvg } from './EffectIcon';

interface RulesModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const RulesModal: React.FC<RulesModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rules-modal-title"
      onClick={onClose}
    >
      <div
        className="alchemy-brass-glow relative max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#473723] bg-[#17130F] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="pointer-events-none absolute top-2.5 left-2.5 h-2.5 w-2.5 border-t border-l border-[#D9A441]/55" />
        <span className="pointer-events-none absolute top-2.5 right-2.5 h-2.5 w-2.5 border-t border-r border-[#D9A441]/55" />

        <div className="flex items-center justify-between border-b border-[#34281A] pb-4">
          <h2 id="rules-modal-title" className="font-display text-xl font-bold text-[#F7EEDB]">
            Трактат алхимика
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть правила"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#3E3020] text-[#A69780] transition-colors hover:border-[#D9A441] hover:text-[#F7EEDB]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4 text-sm leading-relaxed text-[#D8CBB4]">
          <div>
            <h3 className="font-semibold text-[#F7EEDB]">1. Варка вслепую и книга рецептов</h3>
            <p className="mt-1 text-[#A99B84]">
              Мастер видит все скрытые эффекты и растворители на бесконечном поле. Игроки видят только открытые им гексагоны и стартовые растворители. При нажатии{' '}
              <span className="text-[#D9A441]">Приготовить</span> ингредиенты тратятся, зелье попадает в рюкзак неопознанным, а рецепт записывается в книгу. Если после раскрытия отвар оказался пустым, запись автоматически удаляется из книги.
            </p>
          </div>

          <div>
            <h3 className="font-semibold text-[#F7EEDB]">2. Особые линии и свойства схем</h3>
            <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs text-[#A99B84]">
              <li>
                <strong className="text-[#F7EEDB]">Два старта</strong> — выберите любой из двух стартов перед установкой.
              </li>
              <li>
                <strong className="text-[#F7EEDB]">Два финиша</strong> — схема разветвляется (используется максимум 1 раз за зелье).
              </li>
              <li>
                <strong className="text-[#F7EEDB]">Пунктир</strong> — выберите альтернативный маршрут клавишей <kbd className="rounded border border-[#3E3020] px-1 text-[#F5E6C4]">Tab</kbd> или кнопкой внизу; неиспользуемые пунктиры не занимают грани, а отрезанные ими сегменты (включая волнистые) удаляются.
              </li>
              <li>
                <strong className="text-[#F7EEDB]">Бензольное кольцо</strong> — накрывает гекс с эффектом и применяет его 1-го уровня, но только если в зелье есть хотя бы один основной эффект.
              </li>
              <li>
                <strong className="text-[#F7EEDB]">Линии через гексы (хорды)</strong> — соединяют любые две точки напрямую, но блокируют эффект пересечённого гекса.
              </li>
              <li>
                <strong className="text-[#F7EEDB]">Промежутки и волнистая линия</strong> — через промежуток может пройти другая линия; волнистая линия активируется как точка старта только тогда, когда финиш другого ингредиента в цепочке заходит на одну из волнистых линий.
              </li>
            </ul>
          </div>

          <div>
            <h3 className="font-semibold text-[#F7EEDB]">3. Предобработки</h3>
            <div className="mt-2 space-y-2 rounded-lg border border-[#36291B] bg-[#1F1913] p-3 text-xs text-[#C7B89F]">
              <div className="flex items-center gap-2.5">
                <MortarSvg className="h-4 w-4 shrink-0 text-[#D9A441]" />
                <span>
                  <strong className="text-[#F7EEDB]">Ступка (Перемол)</strong> — убирает 1 линию в начале или в конце.
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <Sun className="h-4 w-4 shrink-0 text-[#EBB956]" />
                <span>
                  <strong className="text-[#F7EEDB]">Солнце (Сушка)</strong> — зеркалит схему.
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <Wind className="h-4 w-4 shrink-0 text-[#4DA6C9]" />
                <span>
                  <strong className="text-[#F7EEDB]">Ветер (Эфир)</strong> — меняет местами старт и финиш; при двойном старте ветки финиша становятся пунктиром, и нужно выбрать одну из них.
                </span>
              </div>
              <p className="border-t border-[#36291B] pt-2 text-[#9E8F79]">
                Нельзя перемолоть или высушить дистиллят; нельзя получить дистиллят из сушёного. Свойство в кружке обязательно.
              </p>
            </div>
          </div>

          <div>
            <h3 className="font-semibold text-[#F7EEDB]">4. Токсичность и уровни</h3>
            <p className="mt-1 text-[#A99B84]">
              Чтобы собрать эффект на гексагоне, закончите цепочку на одном из его углов (минимум 2 занятые грани дают 1 уровень, до 5-го). Превышение вместимости яда <Skull className="inline h-3.5 w-3.5 text-[#A3E635]" /> превращает отвар в чистый яд.
            </p>
          </div>
        </div>

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[#D9A441] px-5 py-2 text-sm font-semibold text-[#14100B] transition-colors hover:bg-[#E6B85C]"
          >
            Понятно
          </button>
        </div>
      </div>
    </div>
  );
};
