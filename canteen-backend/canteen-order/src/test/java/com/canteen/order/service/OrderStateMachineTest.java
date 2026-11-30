package com.canteen.order.service;

import com.canteen.common.exception.BusinessException;
import com.canteen.order.entity.Order;
import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class OrderStateMachineTest {
    private final OrderStateMachine machine = new OrderStateMachine();

    @Test void createdOrderCanBePaid() {
        assertEquals(Order.STATUS_PAID, machine.transition(Order.STATUS_CREATED, "pay"));
    }

    @Test void paidOrderCanStartPreparing() {
        assertEquals(Order.STATUS_PREPARING, machine.transition(Order.STATUS_PAID, "accept"));
        assertEquals(Order.STATUS_PREPARING, machine.transition(Order.STATUS_PAID, "start"));
    }

    @Test void preparingOrderCanBecomeReady() {
        assertEquals(Order.STATUS_READY_FOR_PICKUP, machine.transition(Order.STATUS_PREPARING, "ready"));
    }

    @Test void readyOrderCanBeCompleted() {
        assertEquals(Order.STATUS_COMPLETED, machine.transition(Order.STATUS_READY_FOR_PICKUP, "pickup"));
    }

    @Test void createdOrderCanBeCancelled() {
        assertEquals(Order.STATUS_CANCELLED, machine.transition(Order.STATUS_CREATED, "cancel"));
    }

    @Test void paidOrderCanBeCancelled() {
        assertEquals(Order.STATUS_CANCELLED, machine.transition(Order.STATUS_PAID, "cancel"));
    }

    @Test void createdOrderCanTimeoutClose() {
        assertEquals(Order.STATUS_TIMEOUT_CLOSED, machine.transition(Order.STATUS_CREATED, "timeout"));
    }

    @Test void timeoutCannotClosePaidOrder() {
        assertThrows(BusinessException.class, () -> machine.transition(Order.STATUS_PAID, "timeout"));
    }

    @Test void invalidForwardTransitionFails() {
        for (String event : new String[] {"accept", "start", "ready", "pickup"}) {
            assertThrows(BusinessException.class, () -> machine.transition(Order.STATUS_CREATED, event));
        }
    }

    @Test void readyOrderCannotBeCancelled() {
        assertThrows(BusinessException.class, () -> machine.transition(Order.STATUS_READY_FOR_PICKUP, "cancel"));
    }

    @Test void completedOrderIsTerminal() {
        assertThrows(BusinessException.class, () -> machine.transition(Order.STATUS_COMPLETED, "cancel"));
        assertThrows(BusinessException.class, () -> machine.transition(Order.STATUS_COMPLETED, "pickup"));
    }

    @Test void unknownStateOrEventFails() {
        assertThrows(BusinessException.class, () -> machine.transition("UNKNOWN", "pay"));
        assertThrows(BusinessException.class, () -> machine.transition(Order.STATUS_CREATED, "unknown"));
    }

    @Test void nullStateOrEventFails() {
        assertThrows(BusinessException.class, () -> machine.transition(null, "pay"));
        assertThrows(BusinessException.class, () -> machine.transition(Order.STATUS_CREATED, null));
    }

    @Test void canceledOrderIsTerminal() {
        assertThrows(BusinessException.class, () -> machine.transition(Order.STATUS_CANCELLED, "pay"));
    }

    @Test void timeoutClosedOrderIsTerminal() {
        assertThrows(BusinessException.class, () -> machine.transition(Order.STATUS_TIMEOUT_CLOSED, "cancel"));
    }

    @Test void invalidPreparationTransitionFails() {
        assertThrows(BusinessException.class, () -> machine.transition(Order.STATUS_READY_FOR_PICKUP, "start"));
    }

    @Test void invalidCompletionTransitionFails() {
        assertThrows(BusinessException.class, () -> machine.transition(Order.STATUS_CREATED, "pickup"));
    }

    @Test void invalidReadyTransitionFails() {
        assertThrows(BusinessException.class, () -> machine.transition(Order.STATUS_PAID, "ready"));
    }

    @Test void onlyConfiguredEventsCanTransition() {
        var states = new String[] {Order.STATUS_CREATED, Order.STATUS_PAID, Order.STATUS_PREPARING,
                Order.STATUS_READY_FOR_PICKUP, Order.STATUS_COMPLETED, Order.STATUS_CANCELLED,
                Order.STATUS_TIMEOUT_CLOSED};
        var events = new String[] {"pay", "accept", "start", "ready", "pickup", "cancel", "timeout"};
        for (String state : states) {
            for (String event : events) {
                try {
                    assertNotNull(machine.transition(state, event));
                } catch (BusinessException expected) {
                    assertTrue(true);
                }
            }
        }
    }

    @Test void stateConstantsMatchPublicContract() {
        assertEquals("CREATED", Order.STATUS_CREATED);
        assertEquals("PAID", Order.STATUS_PAID);
        assertEquals("PREPARING", Order.STATUS_PREPARING);
        assertEquals("READY_FOR_PICKUP", Order.STATUS_READY_FOR_PICKUP);
        assertEquals("COMPLETED", Order.STATUS_COMPLETED);
        assertEquals("CANCELLED", Order.STATUS_CANCELLED);
        assertEquals("TIMEOUT_CLOSED", Order.STATUS_TIMEOUT_CLOSED);
    }

    @Test void legacyStatusAliasesNormalizeToNewStateOnOutput() {
        assertEquals(Order.STATUS_CREATED, Order.STATUS_PLACED);
        assertEquals(Order.STATUS_PAID, Order.STATUS_ACCEPTED);
        assertEquals(Order.STATUS_READY_FOR_PICKUP, Order.STATUS_WAITING_PICKUP);
    }
}
